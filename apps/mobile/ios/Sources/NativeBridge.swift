import Foundation
import UIKit
import WebKit

final class BridgeError: Error {
    let code: String
    init(code: String) { self.code = code }
}

final class NativeBridge: NSObject, WKScriptMessageHandler {
    static let shared = NativeBridge()

    private let allowedCommands: Set<String> = [
        "appInfo", "credentials.readAll", "credentials.write", "credentials.remove",
        "http.request", "oauth.authorize", "oauth.exchange", "openExternal",
        "share.consume", "exportText",
        "notifications.status", "notifications.requestPermission", "notifications.postLocal", "notifications.setDailyReminder",
    ]

    weak var mainWebView: WKWebView?
    weak var presenter: ViewController?

    private let lock = NSLock()
    private var sharedUrls: [String] = []

    static func isTrustedURL(_ url: URL?) -> Bool {
        guard let u = url, u.scheme == "http", u.host == "127.0.0.1", (u.port ?? 48217) == 48217 else { return false }
        return u.path == "/index.html" || u.path == "/" || u.path.isEmpty
    }

    func enqueueSharedText(_ text: String) {
        guard !text.isEmpty else { return }
        guard let re = try? NSRegularExpression(pattern: #"https://[^\s"'<>]+"#) else { return }
        let ns = text as NSString
        let matches = re.matches(in: text, range: NSRange(location: 0, length: ns.length))
        lock.lock()
        defer { lock.unlock() }
        for m in matches {
            var u = ns.substring(with: m.range)
            while let last = u.last, ".,;".contains(last) { u.removeLast() }
            if u.count <= 2048, !u.isEmpty, !sharedUrls.contains(u), sharedUrls.count < 20 {
                sharedUrls.append(u)
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "yanjianNative", message.frameInfo.isMainFrame else { return }
        let webView = message.webView ?? mainWebView
        guard Self.isTrustedURL(webView?.url), let raw = message.body as? String, raw.count <= 12 * 1024 * 1024 else { return }
        guard let data = raw.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = obj["id"] as? String,
              id.range(of: #"^[0-9a-fA-F-]{36}$"#, options: .regularExpression) != nil,
              let command = obj["command"] as? String,
              allowedCommands.contains(command) else { return }
        let args = (obj["args"] as? [String: Any]) ?? [:]
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            Task { await self?.runCommand(id: id, command: command, args: args) }
        }
    }

    private func runCommand(id: String, command: String, args: [String: Any]) async {
        var envelope: [String: Any] = ["id": id]
        do {
            let data = try await execute(command: command, args: args)
            envelope["ok"] = true
            envelope["data"] = data
            envelope["code"] = ""
            envelope["message"] = ""
            NSLog("YanjianBridge command=%@ result=ok", command)
        } catch let err as BridgeError {
            envelope["ok"] = false
            envelope["data"] = NSNull()
            envelope["code"] = err.code
            envelope["message"] = "Native operation failed"
            NSLog("YanjianBridge command=%@ result=fail code=%@", command, err.code)
        } catch {
            envelope["ok"] = false
            envelope["data"] = NSNull()
            envelope["code"] = "native_error"
            envelope["message"] = "Native operation failed"
            NSLog("YanjianBridge command=%@ result=fail code=native_error", command)
        }
        reply(envelope: envelope)
    }

    private func execute(command: String, args: [String: Any]) async throws -> Any {
        switch command {
        case "appInfo":
            return ["platform": "ios", "version": "0.7.1", "protocolVersion": 1]
        case "credentials.readAll":
            return try KeychainStore.readAll()
        case "credentials.write":
            let slot = (args["slot"] as? String) ?? ""
            try KeychainStore.write(slot: slot, value: args["value"] as? [String: Any])
            return ["ok": true]
        case "credentials.remove":
            let slot = (args["slot"] as? String) ?? ""
            try KeychainStore.remove(slot: slot)
            return ["ok": true]
        case "http.request":
            return try await HttpBridge.request(args: args)
        case "oauth.exchange":
            return try await HttpBridge.exchange(args: args)
        case "oauth.authorize":
            let authorizeUrl = (args["authorizeUrl"] as? String) ?? ""
            let prefix = (args["callbackUrlPrefix"] as? String) ?? ""
            guard let u = URL(string: authorizeUrl), u.scheme == "https", u.host == "github.com", !prefix.hasPrefix("http://") else {
                throw BridgeError(code: "invalid_args")
            }
            guard let p = self.presenter else { throw BridgeError(code: "user_denied") }
            return try await p.presentOAuth(authorizeUrl: authorizeUrl, callbackUrlPrefix: prefix)
        case "openExternal":
            let raw = (args["url"] as? String) ?? ""
            guard let url = URL(string: raw), let scheme = url.scheme?.lowercased(), ["https", "zotero", "obsidian"].contains(scheme) else {
                throw BridgeError(code: "invalid_args")
            }
            await MainActor.run { UIApplication.shared.open(url, options: [:], completionHandler: nil) }
            return ["ok": true]
        case "notifications.status":
            return await NotificationBridge.shared.status()
        case "notifications.requestPermission":
            return await NotificationBridge.shared.requestPermission()
        case "notifications.postLocal":
            return try await NotificationBridge.shared.postLocal(args: args)
        case "notifications.setDailyReminder":
            return try await NotificationBridge.shared.setDailyReminder(args: args)
        case "share.consume":
            let drained: [String] = lock.withLock {
                let current = sharedUrls
                sharedUrls.removeAll()
                return current
            }
            let groupUrls = ShareQueueStore.drain()
            var merged: [String] = []
            for u in drained + groupUrls where !merged.contains(u) {
                merged.append(u)
            }
            NSLog("YanjianBridge share.consume memory=%d group=%d merged=%d", drained.count, groupUrls.count, merged.count)
            return ["urls": merged, "texts": [String]()]
        case "exportText":
            let rawName = (args["filename"] as? String) ?? "export.json"
            let content = (args["content"] as? String) ?? ""
            if content.count > 5 * 1024 * 1024 { throw BridgeError(code: "invalid_args") }
            let clean = String(rawName.map { ch -> Character in
                (ch.isASCII && (ch.isLetter || ch.isNumber || ch == "." || ch == "_" || ch == "-")) ? ch : "_"
            })
            let name = clean.isEmpty ? "export.json" : clean
            let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
            let dest = dir.appendingPathComponent(name).standardizedFileURL
            guard dest.deletingLastPathComponent().path == dir.standardizedFileURL.path else {
                throw BridgeError(code: "invalid_args")
            }
            do {
                try content.data(using: .utf8)?.write(to: dest, options: .atomic)
            } catch {
                throw BridgeError(code: "storage_unavailable")
            }
            return ["path": dest.path]
        default:
            throw BridgeError(code: "unknown_command")
        }
    }

    private func reply(envelope: [String: Any]) {
        guard let json = try? JSONSerialization.data(withJSONObject: envelope, options: []),
              let b64 = String(data: json.base64EncodedData(), encoding: .utf8) else { return }
        let js = "window.dispatchEvent(new CustomEvent('yanjian-native-result',{detail:JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('" + b64 + "'),function(c){return c.charCodeAt(0);})))}));"
        DispatchQueue.main.async { [weak self] in
            guard let wv = self?.mainWebView, Self.isTrustedURL(wv.url) else { return }
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

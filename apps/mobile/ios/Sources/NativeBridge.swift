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
        "notifications.status", "notifications.requestPermission", "notifications.postLocal", "notifications.configureWatch",
    ]

    weak var mainWebView: WKWebView?
    weak var presenter: ViewController?

    // Clear any protected partial transfer on launch even if no new export is requested.
    private let backupParts = BackupParts.shared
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
            envelope["message"] = err.code
            NSLog("YanjianBridge command=%@ result=fail code=%@", command, err.code)
        } catch {
            envelope["ok"] = false
            envelope["data"] = NSNull()
            envelope["code"] = "native_error"
            envelope["message"] = "native_error"
            NSLog("YanjianBridge command=%@ result=fail code=native_error", command)
        }
        reply(envelope: envelope)
    }

    private func execute(command: String, args: [String: Any]) async throws -> Any {
        switch command {
        case "appInfo":
            return ["platform": "ios", "version": "0.8.1", "protocolVersion": 1]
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
            return await NotificationBridge.shared.status(summaryOnly: args["summaryOnly"] as? Bool == true)
        case "notifications.requestPermission":
            return await NotificationBridge.shared.requestPermission()
        case "notifications.postLocal":
            return try await NotificationBridge.shared.postLocal(args: args)
        case "notifications.configureWatch":
            return try await NotificationBridge.shared.configureWatch(args: args)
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
            if let phase = args["phase"] as? String, phase == "abort" {
                guard let id = UUID(uuidString: args["transfer"] as? String ?? "") else {
                    throw BridgeError(code: "invalid_args")
                }
                await backupParts.abort(id)
                return ["ok": true]
            }
            guard await MainActor.run(body: { BackupExport.onSettings(self.mainWebView?.url) }) else {
                throw BridgeError(code: "invalid_args")
            }
            if args["phase"] != nil {
                guard let id = UUID(uuidString: args["transfer"] as? String ?? ""),
                      let total = args["total"] as? Int else { throw BridgeError(code: "invalid_args") }
                if args["phase"] as? String == "append",
                   let piece = args["piece"] as? String, let offset = args["offset"] as? Int {
                    let received = try await backupParts.append(id, piece: piece, offset: offset, length: total)
                    return ["received": received]
                }
                guard args["phase"] as? String == "save",
                      let name = args["exportName"] as? String, Self.validExportName(name) else {
                    throw BridgeError(code: "invalid_args")
                }
                let source = try await backupParts.finish(id, length: total, name: name)
                defer { try? FileManager.default.removeItem(at: source.deletingLastPathComponent()) }
                try await BackupExport.shared.save(source)
                return ["ok": true]
            }
            guard let name = args["filename"] as? String,
                  Self.validExportName(name),
                  let content = args["content"] as? String,
                  !content.isEmpty, content.utf8.count <= 5 * 1024 * 1024 else {
                throw BridgeError(code: "invalid_args")
            }
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("export-" + UUID().uuidString, isDirectory: true)
            defer { try? FileManager.default.removeItem(at: folder) }
            let source = folder.appendingPathComponent(name)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
                try Data(content.utf8).write(to: source, options: [.atomic, .completeFileProtection])
            } catch {
                throw BridgeError(code: "storage_unavailable")
            }
            try await BackupExport.shared.save(source)
            return ["saved": true]
        default:
            throw BridgeError(code: "unknown_command")
        }
    }

    private static func validExportName(_ name: String) -> Bool {
        name.range(of: #"^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,74}\.json\z"#, options: .regularExpression) != nil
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

// Retain the delegate until Files finishes copying the temporary archive.
// Only the native picker receives a URL. Nothing grants access to Documents.
@MainActor
private final class BackupExport: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    static let shared = BackupExport()
    private var active: UIDocumentPickerViewController?
    private var pending: CheckedContinuation<Void, Error>?

    static func onSettings(_ url: URL?) -> Bool {
        guard NativeBridge.isTrustedURL(url), let route = url?.fragment?.split(separator: "?").first else { return false }
        return route == "settings" || route == "/settings"
    }

    func save(_ source: URL) async throws {
        guard active == nil, let host = NativeBridge.shared.presenter,
              host.viewIfLoaded?.window != nil, host.presentedViewController == nil,
              Self.onSettings(host.webView.url) else {
            throw BridgeError(code: "storage_unavailable")
        }
        let picker = UIDocumentPickerViewController(forExporting: [source], asCopy: true)
        picker.delegate = self
        picker.presentationController?.delegate = self
        try await withCheckedThrowingContinuation { continuation in
            active = picker
            pending = continuation
            host.present(picker, animated: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 270) { [weak self, weak picker] in
                guard let picker, self?.active === picker else { return }
                picker.dismiss(animated: true)
                self?.finish(picker, error: BridgeError(code: "timeout"))
            }
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(controller, error: urls.isEmpty ? BridgeError(code: "storage_unavailable") : nil)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(controller, error: BridgeError(code: "cancelled"))
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(presentationController.presentedViewController, error: BridgeError(code: "cancelled"))
    }

    private func finish(_ controller: UIViewController, error: BridgeError?) {
        guard controller === active, let continuation = pending else { return }
        active = nil
        pending = nil
        if let error {
            continuation.resume(throwing: error)
        } else {
            continuation.resume()
        }
    }
}

import Foundation

final class NoRedirectSessionDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

enum HttpBridge {
    static let sharedDelegate = NoRedirectSessionDelegate()
    static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 60
        cfg.httpCookieAcceptPolicy = .never
        cfg.httpShouldSetCookies = false
        cfg.urlCache = nil
        return URLSession(configuration: cfg, delegate: sharedDelegate, delegateQueue: nil)
    }()

    private static func validateHttps(_ raw: String) throws -> URL {
        guard let u = URL(string: raw), u.scheme?.lowercased() == "https",
              let host = u.host, !host.isEmpty, u.user == nil, u.password == nil else {
            throw BridgeError(code: "invalid_args")
        }
        return u
    }

    static func request(args: [String: Any]) async throws -> [String: Any] {
        let urlStr = (args["url"] as? String) ?? ""
        let url = try validateHttps(urlStr)
        let method = (((args["method"] as? String) ?? "GET").uppercased())
        let allowedMethods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]
        var req = URLRequest(url: url)
        req.httpMethod = allowedMethods.contains(method) ? method : "GET"

        if let headers = args["headers"] as? [String: Any] {
            let hostLower = url.host?.lowercased() ?? ""
            // The only authenticated github.com request is the read-only pack endpoint.
            let uploadPack = method == "POST" && urlStr.range(
                of: #"^https://github[.]com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+[.]git/git-upload-pack$"#,
                options: .regularExpression
            ) != nil
            for (k, v) in headers {
                let lk = k.lowercased()
                if lk == "origin" || lk == "host" || lk == "content-length" { continue }
                guard let val = v as? String else { continue }
                if lk == "authorization" && hostLower != "api.github.com" && hostLower != "api.zotero.org" && !uploadPack {
                    throw BridgeError(code: "invalid_args")
                }
                req.setValue(val, forHTTPHeaderField: k)
            }
        }
        if let body = args["body"] as? String, req.httpMethod != "GET", req.httpMethod != "HEAD" {
            req.httpBody = body.data(using: .utf8)
        }
        return try await perform(req)
    }

    private static func perform(_ req: URLRequest) async throws -> [String: Any] {
        do {
            let (data, resp) = try await session.data(for: req)
            guard let http = resp as? HTTPURLResponse else { throw BridgeError(code: "network_failed") }
            if data.count > 16 * 1024 * 1024 { throw BridgeError(code: "invalid_response") }
            var h: [String: String] = [:]
            for (k, v) in http.allHeaderFields {
                let key = String(describing: k).lowercased()
                h[key] = String(describing: v)
            }
            return ["status": http.statusCode, "headers": h, "bodyBase64": data.base64EncodedString()]
        } catch let e as BridgeError {
            throw e
        } catch let e as URLError {
            if e.code == .timedOut { throw BridgeError(code: "timeout") }
            throw BridgeError(code: "network_failed")
        } catch {
            throw BridgeError(code: "network_failed")
        }
    }

    static func exchange(args: [String: Any]) async throws -> [String: Any] {
        let gw = ((args["gatewayUrl"] as? String) ?? "").replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        let code = (args["code"] as? String) ?? ""
        let cv = (args["codeVerifier"] as? String) ?? ""
        let ru = (args["redirectUri"] as? String) ?? ""
        guard code.range(of: #"^[-_a-zA-Z0-9.]{1,512}$"#, options: .regularExpression) != nil,
              cv.range(of: #"^[A-Za-z0-9._~-]{43,128}$"#, options: .regularExpression) != nil,
              ru.hasPrefix("https://"), !gw.isEmpty else {
            throw BridgeError(code: "invalid_args")
        }
        let _ = try validateHttps(gw)
        var req = URLRequest(url: URL(string: gw + "/auth/oauth/exchange")!)
        req.httpMethod = "POST"
        req.setValue("https://king-ty.github.io", forHTTPHeaderField: "Origin")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("Yanjian-Mobile/1", forHTTPHeaderField: "User-Agent")
        let payload: [String: Any] = ["code": code, "code_verifier": cv, "redirect_uri": ru]
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let raw = try await perform(req)
        let bodyData = Data(base64Encoded: (raw["bodyBase64"] as? String) ?? "") ?? Data()
        var parsed: Any = ["error": "Non-JSON gateway response"]
        if let obj = try? JSONSerialization.jsonObject(with: bodyData) {
            parsed = obj
        }
        return ["status": raw["status"] as? Int ?? 502, "body": parsed]
    }
}

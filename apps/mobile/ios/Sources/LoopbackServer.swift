import Darwin
import Foundation

final class LoopbackServer {
    static let shared = LoopbackServer()
    static let port: UInt16 = 48217
    static let origin = "http://127.0.0.1:48217"

    private var listenFD: Int32 = -1
    private var acceptSource: DispatchSourceRead?
    private let acceptQueue = DispatchQueue(label: "app.yanjian.loopback.accept")
    private let connQueue = DispatchQueue(label: "app.yanjian.loopback.conn", attributes: .concurrent)
    private let webRoot: URL
    #if YANJIAN_QA_DRIVER
    static var qaEvaluator: ((String, @escaping (Any?, String?) -> Void) -> Void)?
    #endif

    private init() {
        let base = Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")
        webRoot = base.appendingPathComponent("web", isDirectory: true).standardizedFileURL
    }

    func start() {
        acceptQueue.async { [weak self] in self?.startLocked() }
    }

    private func startLocked() {
        if listenFD >= 0 { return }
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(Self.port).bigEndian
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

        let bindOK = withUnsafePointer(to: &addr) { ptr -> Bool in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.bind(fd, sa, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0
            }
        }
        guard bindOK, Darwin.listen(fd, 32) == 0 else {
            close(fd)
            return
        }
        listenFD = fd
        let src = DispatchSource.makeReadSource(fileDescriptor: fd, queue: acceptQueue)
        src.setEventHandler { [weak self] in self?.acceptOne() }
        acceptSource = src
        src.resume()
        NSLog("YanjianLoopback listening on 127.0.0.1:%u", Self.port)
    }

    private func acceptOne() {
        let cfd = Darwin.accept(listenFD, nil, nil)
        guard cfd >= 0 else { return }
        var timeout = timeval(tv_sec: 15, tv_usec: 0)
        setsockopt(cfd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(cfd, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        connQueue.async { [weak self] in self?.handleClient(cfd) }
    }

    private func handleClient(_ fd: Int32) {
        var acc = Data()
        let terminator = Data([13, 10, 13, 10])
        while acc.range(of: terminator) == nil {
            if acc.count > 65536 {
                sendHTTP(fd, status: 431, reason: "Request Header Fields Too Large", mime: "text/plain", body: Data(), headOnly: false)
                close(fd)
                return
            }
            var buf = [UInt8](repeating: 0, count: 16384)
            let n = recv(fd, &buf, buf.count, 0)
            if n <= 0 {
                close(fd)
                return
            }
            acc.append(contentsOf: buf[0..<n])
        }
        handleRequest(fd, raw: acc)
    }

    private func handleRequest(_ fd: Int32, raw: Data) {
        guard let text = String(data: raw, encoding: .utf8) else {
            sendHTTP(fd, status: 400, reason: "Bad Request", mime: "text/plain", body: Data(), headOnly: false)
            close(fd)
            return
        }
        let firstLine = text.components(separatedBy: "\r\n").first ?? ""
        let parts = firstLine.split(separator: " ").map(String.init)
        guard parts.count >= 2 else {
            sendHTTP(fd, status: 400, reason: "Bad Request", mime: "text/plain", body: Data(), headOnly: false)
            close(fd)
            return
        }
        let target = parts[1]
        let reqPath = target.split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
        #if YANJIAN_QA_DRIVER
        if parts[0] == "POST" && reqPath == "/__qa_eval__" {
            let headerPart = text.components(separatedBy: "\r\n\r\n").first ?? ""
            var b64: String?
            for line in headerPart.components(separatedBy: "\r\n") {
                let kv = line.split(separator: ":", maxSplits: 1)
                if kv.count == 2 && kv[0].trimmingCharacters(in: .whitespaces).lowercased() == "x-yanjian-qa-expr" {
                    b64 = kv[1].trimmingCharacters(in: .whitespaces)
                }
            }
            guard let s = b64, let bytes = Data(base64Encoded: s), let expr = String(data: bytes, encoding: .utf8),
                  let eval = Self.qaEvaluator else {
                sendJSON(fd, status: 400, json: "{\"error\":\"invalid qa eval header\"}")
                close(fd)
                return
            }
            DispatchQueue.main.async { [weak self] in
                eval(expr) { val, err in
                    if let self = self {
                        if let err = err {
                            let safe = (try? JSONSerialization.data(withJSONObject: ["__qaError": err])).flatMap { String(data: $0, encoding: .utf8) } ?? "{\"__qaError\":\"eval\"}"
                            self.sendJSON(fd, status: 200, json: safe)
                        } else {
                            let v: Any = val ?? NSNull()
                            if JSONSerialization.isValidJSONObject(["v": v]),
                               let data = try? JSONSerialization.data(withJSONObject: ["v": v]),
                               let s = String(data: data, encoding: .utf8),
                               s.hasPrefix("{\"v\":") {
                                self.sendJSON(fd, status: 200, json: String(s.dropFirst(5).dropLast()))
                            } else {
                                self.sendJSON(fd, status: 200, json: "null")
                            }
                        }
                    }
                    close(fd)
                }
            }
            return
        }
        #endif
        guard parts[0] == "GET" || parts[0] == "HEAD" else {
            sendHTTP(fd, status: 405, reason: "Method Not Allowed", mime: "text/plain", body: Data("Method Not Allowed".utf8), headOnly: false)
            close(fd)
            return
        }
        let rawPath = reqPath
        guard let decoded = rawPath.removingPercentEncoding, !decoded.contains("..") else {
            sendHTTP(fd, status: 403, reason: "Forbidden", mime: "text/plain", body: Data(), headOnly: false)
            close(fd)
            return
        }
        var rel = decoded
        if rel == "/" { rel = "/index.html" }
        let allowed = rel == "/index.html" || rel.range(of: #"^/assets/[A-Za-z0-9_.-]+$"#, options: .regularExpression) != nil
        guard allowed else {
            sendHTTP(fd, status: 403, reason: "Forbidden", mime: "text/plain", body: Data("Forbidden".utf8), headOnly: parts[0] == "HEAD")
            close(fd)
            return
        }
        let fileURL = webRoot.appendingPathComponent(String(rel.dropFirst())).standardizedFileURL
        let rootPath = webRoot.path.hasSuffix("/") ? String(webRoot.path.dropLast()) : webRoot.path
        guard fileURL.path.hasPrefix(rootPath + "/"), let data = try? Data(contentsOf: fileURL) else {
            sendHTTP(fd, status: 404, reason: "Not Found", mime: "text/plain", body: Data("Not Found".utf8), headOnly: parts[0] == "HEAD")
            close(fd)
            return
        }
        sendHTTP(fd, status: 200, reason: "OK", mime: Self.mimeFor(rel), body: data, headOnly: parts[0] == "HEAD")
        close(fd)
    }

    private static func mimeFor(_ path: String) -> String {
        if path.hasSuffix(".html") { return "text/html; charset=utf-8" }
        if path.hasSuffix(".js") || path.hasSuffix(".mjs") { return "application/javascript; charset=utf-8" }
        if path.hasSuffix(".css") { return "text/css; charset=utf-8" }
        if path.hasSuffix(".svg") { return "image/svg+xml" }
        if path.hasSuffix(".json") { return "application/json" }
        if path.hasSuffix(".png") { return "image/png" }
        return "application/octet-stream"
    }

    #if YANJIAN_QA_DRIVER
    private func sendJSON(_ fd: Int32, status: Int, json: String) {
        writeAll(fd, Data("HTTP/1.1 \(status) OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: \(Data(json.utf8).count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".utf8) + Data(json.utf8))
    }
    #endif

    private func sendHTTP(_ fd: Int32, status: Int, reason: String, mime: String, body: Data, headOnly: Bool) {
        var header = "HTTP/1.1 \(status) \(reason)\r\n"
        header += "Content-Type: \(mime)\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"
        var payload = Data(header.utf8)
        if !headOnly { payload.append(body) }
        writeAll(fd, payload)
    }

    private func writeAll(_ fd: Int32, _ data: Data) {
        data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            var sent = 0
            while sent < data.count {
                let n = send(fd, base.advanced(by: sent), data.count - sent, 0)
                if n <= 0 { break }
                sent += n
            }
        }
    }
}

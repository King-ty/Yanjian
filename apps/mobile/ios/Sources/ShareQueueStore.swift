import Foundation
import Darwin

enum ShareQueueStore {
    static let appGroup = "group.app.yanjian.mobile"
    private static let queueFileName = "yanjian-share-queue-v1.json"
    private static let lockFileName = "yanjian-share-queue.lock"
    private static let maxItems = 100

    static var containerURLProvider: () -> URL? = {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: ShareQueueStore.appGroup)
    }

    static var isAvailable: Bool {
        containerDir() != nil
    }

    private static func containerDir() -> URL? {
        containerURLProvider()
    }

    private static func withLock<T>(_ body: () -> T) -> T? {
        guard let dir = containerDir() else { return nil }
        let lockPath = dir.appendingPathComponent(lockFileName).path
        let fd = open(lockPath, O_CREAT | O_RDWR, 0o644)
        if fd < 0 { return nil }
        defer { close(fd) }
        if flock(fd, LOCK_EX) != 0 { return nil }
        defer { flock(fd, LOCK_UN) }
        return body()
    }

    static func extractUrls(from text: String) -> [String] {
        guard !text.isEmpty, let re = try? NSRegularExpression(pattern: #"https://[^\s"'<>]+"#) else { return [] }
        let ns = text as NSString
        return re.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            var u = ns.substring(with: m.range)
            while let last = u.last, ".,;".contains(last) { u.removeLast() }
            return u.count <= 2048 && !u.isEmpty ? u : nil
        }
    }

    @discardableResult
    static func append(urls: [String]) -> Int {
        let clean = Array(urls.flatMap { extractUrls(from: $0) }.prefix(maxItems))
        guard !clean.isEmpty else { return 0 }
        return withLock {
            var existing = readAllUnlocked()
            var added = 0
            for u in clean where !existing.contains(u) {
                existing.append(u)
                added += 1
            }
            if existing.count > maxItems { existing = Array(existing.suffix(maxItems)) }
            writeAllUnlocked(existing)
            return added
        } ?? 0
    }

    static func pendingCount() -> Int {
        withLock { readAllUnlocked().count } ?? 0
    }

    static func drain() -> [String] {
        return withLock {
            let current = readAllUnlocked()
            if !current.isEmpty { writeAllUnlocked([]) }
            return current
        } ?? []
    }

    private static func queueURL() -> URL? {
        containerDir()?.appendingPathComponent(queueFileName)
    }

    private static func readAllUnlocked() -> [String] {
        guard let url = queueURL(), let data = try? Data(contentsOf: url),
              let list = (try? JSONSerialization.jsonObject(with: data)) as? [String] else { return [] }
        return list.filter { $0.hasPrefix("https://") && $0.count <= 2048 }
    }

    private static func writeAllUnlocked(_ items: [String]) {
        guard let url = queueURL(), let data = try? JSONSerialization.data(withJSONObject: items) else { return }
        try? data.write(to: url, options: [.atomic])
    }
}

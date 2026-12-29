import Foundation

// This private staging area is never exposed to the web view. The document
// picker receives a complete protected file, even for multi-message exports.
actor BackupParts {
    static let shared = BackupParts()
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent("YanjianBackupParts", isDirectory: true)
    private var transfer: UUID?
    private var folder: URL?
    private var handle: FileHandle?
    private var received = 0
    private var total = 0
    private var expiry: Task<Void, Never>?
    private var deadline: TimeInterval = 0

    private init() {
        // A force-quit may have interrupted cleanup of the previous transfer.
        try? FileManager.default.removeItem(at: root)
    }

    private func reset() {
        expiry?.cancel()
        expiry = nil
        try? handle?.close()
        handle = nil
        if let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil
        transfer = nil
        received = 0
        total = 0
    }

    private func expire() {
        if ProcessInfo.processInfo.systemUptime >= deadline { reset() }
    }

    func abort(_ id: UUID) {
        if id == transfer { reset() }
    }

    func append(_ id: UUID, piece: String, offset: Int, length: Int) throws -> Int {
        expire()
        let bytes = Data(piece.utf8)
        guard length > 5 * 1024 * 1024, length <= 128 * 1024 * 1024,
              offset == received, !bytes.isEmpty, bytes.count <= 1024 * 1024,
              offset <= length - bytes.count,
              transfer == nil || (id == transfer && total == length) else {
            throw BridgeError(code: "invalid_args")
        }
        do {
            if transfer == nil {
                let dir = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
                folder = dir
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let url = dir.appendingPathComponent("data.tmp")
                try Data().write(to: url, options: [.completeFileProtection])
                handle = try FileHandle(forWritingTo: url)
                transfer = id
                total = length
            }
            guard let handle else { throw BridgeError(code: "storage_unavailable") }
            try handle.write(contentsOf: bytes)
            received += bytes.count
            deadline = ProcessInfo.processInfo.systemUptime + 90
            expiry?.cancel()
            expiry = Task { [weak self] in
                do { try await Task.sleep(nanoseconds: 90_000_000_000) } catch { return }
                await self?.expire()
            }
            return received
        } catch {
            reset()
            throw BridgeError(code: "storage_unavailable")
        }
    }

    func finish(_ id: UUID, length: Int, name: String) throws -> URL {
        expire()
        guard id == transfer, received == total, total == length,
              let folder, let handle else { throw BridgeError(code: "invalid_args") }
        defer { reset() }
        do {
            guard try handle.offset() == UInt64(total) else { throw BridgeError(code: "storage_unavailable") }
            try handle.close()
            self.handle = nil
            let source = folder.appendingPathComponent(name)
            try FileManager.default.moveItem(at: folder.appendingPathComponent("data.tmp"), to: source)
            self.folder = nil  // The picker caller takes over deletion after copy or cancel.
            return source
        } catch {
            throw BridgeError(code: "storage_unavailable")
        }
    }
}

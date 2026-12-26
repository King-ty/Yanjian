import Foundation
import Security

enum KeychainStore {
    static let service = "app.yanjian.mobile.creds"
    static let slots = ["github", "zotero", "obsidianVault"]

    private static func baseQuery(slot: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: slot,
        ]
    }

    private static func writeItem(slot: String, data: Data) throws {
        let query = baseQuery(slot: slot)
        let attrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            var add = query
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(add as CFDictionary, nil)
            if status == errSecDuplicateItem {
                status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
            }
        }
        if status != errSecSuccess {
            NSLog("YanjianKeychain write failed slot=%@ status=%d", slot, status)
            throw BridgeError(code: "storage_unavailable")
        }
    }

    static func write(slot: String, value: [String: Any]?) throws {
        guard slots.contains(slot), let value = value else { throw BridgeError(code: "invalid_args") }
        let token = (value["token"] as? String) ?? ""
        let remembered = (value["remembered"] as? Bool) ?? true
        if !remembered || token.isEmpty {
            try remove(slot: slot)
            return
        }
        var clean: [String: Any] = [
            "token": token,
            "remembered": true,
            "generation": (value["generation"] as? String) ?? UUID().uuidString.lowercased(),
        ]
        if let exp = value["expiresAt"] as? Double { clean["expiresAt"] = exp }
        let data = try JSONSerialization.data(withJSONObject: clean)
        try writeItem(slot: slot, data: data)
    }

    static func remove(slot: String) throws {
        guard slots.contains(slot) else { throw BridgeError(code: "invalid_args") }
        let status = SecItemDelete(baseQuery(slot: slot) as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound {
            NSLog("YanjianKeychain remove failed slot=%@ status=%d", slot, status)
            throw BridgeError(code: "storage_unavailable")
        }
    }

    static func readAll() throws -> [String: Any] {
        var slotsOut: [String: Any] = [:]
        for slot in slots {
            var query = baseQuery(slot: slot)
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            var item: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &item)
            if status == errSecItemNotFound {
                slotsOut[slot] = NSNull()
                continue
            }
            if status != errSecSuccess {
                NSLog("YanjianKeychain read failed slot=%@ status=%d", slot, status)
                throw BridgeError(code: "storage_unavailable")
            }
            guard let data = item as? Data,
                  let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let token = obj["token"] as? String, !token.isEmpty else {
                slotsOut[slot] = NSNull()
                continue
            }
            slotsOut[slot] = obj
        }
        return ["slots": slotsOut]
    }
}

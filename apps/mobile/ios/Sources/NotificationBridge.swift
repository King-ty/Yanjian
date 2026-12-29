import Foundation
import UserNotifications
import WebKit

final class NotificationBridge: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationBridge()
    static let dailyId = "yanjian.daily.reminder"
    private static let idRe = #"^[A-Za-z0-9._-]{1,64}$"#
    private static let targetRe = #"^#[A-Za-z0-9/_-]{1,60}$"#

    weak var mainWebView: WKWebView?
    private static var pendingTarget: String?

    private override init() {
        super.init()
    }

    func register() {
        UNUserNotificationCenter.current().delegate = self
    }

    private static func match(_ s: String, _ pattern: String) -> Bool {
        s.range(of: pattern, options: .regularExpression) != nil
    }

    static func isValidTarget(_ s: String) -> Bool {
        match(s, targetRe)
    }

    private static func isValidPostArgs(_ args: [String: Any]) -> (String, String, String, String)? {
        guard let id = args["notifId"] as? String,
              let titleRaw = args["title"] as? String,
              let body = args["body"] as? String,
              let target = args["target"] as? String else { return nil }
        let title = titleRaw.trimmingCharacters(in: .whitespacesAndNewlines)
        if !match(id, idRe) || title.isEmpty || title.count > 80 || body.count > 240 || !isValidTarget(target) {
            return nil
        }
        return (id, title, body, target)
    }

    private func permissionEnabledNow() async -> Bool {
        let s = await UNUserNotificationCenter.current().notificationSettings()
        return s.authorizationStatus == .authorized || s.authorizationStatus == .provisional || s.authorizationStatus == .ephemeral
    }

    func status(summaryOnly: Bool = false) async -> [String: Any] {
        let enabled = await permissionEnabledNow()
        var snapshot: [String: Any] = [
            "permissionEnabled": enabled,
            "watchScheduled": false,
            "reminderMode": "unsupported-background-check",
            "nextTriggerAt": 0,
            "scheduledCount": 0,
            "lastCheckAt": 0,
            "lastFound": 0,
            "lastCheckSummary": "unsupported"
        ]
        // Only explicit inspection callers need identifiers and delivery targets.
        if summaryOnly { return snapshot }
        let center = UNUserNotificationCenter.current()
        let reqs = await center.pendingNotificationRequests()
        let delivered = await center.deliveredNotifications()
        var targetMap: [String: String] = [:]
        for n in delivered {
            if let t = n.request.content.userInfo["target"] as? String { targetMap[n.request.identifier] = t }
        }
        snapshot["pendingIds"] = reqs.map { $0.identifier }
        snapshot["deliveredIds"] = delivered.map { $0.request.identifier }
        snapshot["deliveredTargets"] = targetMap
        return snapshot
    }

    func requestPermission() async -> [String: Any] {
        let center = UNUserNotificationCenter.current()
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        let already = await permissionEnabledNow()
        let enabled = granted || already
        return ["permissionEnabled": enabled]
    }

    func postLocal(args: [String: Any]) async throws -> [String: Any] {
        guard let (id, title, body, target) = Self.isValidPostArgs(args) else {
            throw BridgeError(code: "invalid_args")
        }
        let center = UNUserNotificationCenter.current()
        guard await permissionEnabledNow() else { return ["posted": false] }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.userInfo = ["target": target]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 3.0, repeats: false)
        let req = UNNotificationRequest(identifier: id, content: content, trigger: trigger)
        do {
            try await center.add(req)
            return ["posted": true]
        } catch {
            return ["posted": false]
        }
    }

    func configureWatch(args: [String: Any]) async throws -> [String: Any] {
        guard let enabled = args["enabled"] as? Bool,
              let times = args["times"] as? [String], !times.isEmpty, times.count <= 5,
              let inc = args["includeTitles"] as? Bool,
              let repo = args["repo"] as? [String: Any],
              let branch = repo["branch"] as? String, !branch.isEmpty else {
            throw BridgeError(code: "invalid_args")
        }
        _ = (enabled, inc, branch, times)
        // iOS does not allow user apps to wake up and pull remote data on a timer.
        // Report unsupported explicitly instead of scheduling a blind empty alarm.
        return await status(summaryOnly: true)
    }

    func applyPendingTarget() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let t = Self.pendingTarget else { return }
            let wv = self.mainWebView ?? NativeBridge.shared.mainWebView
            guard let wv = wv, NativeBridge.isTrustedURL(wv.url), !wv.isLoading else { return }
            wv.evaluateJavaScript("window.location.hash = \"" + t + "\"", completionHandler: nil)
            Self.pendingTarget = nil
            NSLog("YanjianNotify routed target=%@", t)
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        NSLog("YanjianNotify willPresent id=%@", notification.request.identifier)
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        NSLog("YanjianNotify didReceive id=%@", response.notification.request.identifier)
        let t = (response.notification.request.content.userInfo["target"] as? String) ?? "#inbox"
        if Self.isValidTarget(t) {
            Self.pendingTarget = t
            applyPendingTarget()
        }
        completionHandler()
    }
}

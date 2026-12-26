import UIKit

final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        LoopbackServer.shared.start()
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let cfg = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        cfg.delegateClass = SceneDelegate.self
        return cfg
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        return Self.handleIncomingURL(url)
    }

    @discardableResult
    static func handleIncomingURL(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "yanjian" else { return false }
        var candidates: [String] = []
        if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let items = comps.queryItems {
            for item in items where item.name == "url" || item.name == "text" {
                if let v = item.value { candidates.append(v) }
            }
        }
        if candidates.isEmpty, let host = url.host, host == "share" {
            let raw = String(url.path.dropFirst())
            if !raw.isEmpty { candidates.append(raw) }
        }
        let joined = candidates.joined(separator: " ")
        NativeBridge.shared.enqueueSharedText(joined)
        return true
    }
}

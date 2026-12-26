import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        LoopbackServer.shared.start()
        let vc = ViewController()
        let w = UIWindow(windowScene: windowScene)
        w.rootViewController = vc
        w.makeKeyAndVisible()
        window = w
        for ctx in connectionOptions.urlContexts {
            AppDelegate.handleIncomingURL(ctx.url)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for ctx in URLContexts {
            AppDelegate.handleIncomingURL(ctx.url)
        }
    }
}

import UIKit
import WebKit

final class ViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    private var oauthVC: OAuthModalViewController?
    private var didInitialLoad = false

    override init(nibName nibNameOrNil: String?, bundle nibBundleOrNil: Bundle?) {
        let cfg = WKWebViewConfiguration()
        let ucc = WKUserContentController()
        ucc.addUserScript(WKUserScript(
            source: "window.YanjianNative = { postMessage: function(s) { window.webkit.messageHandlers.yanjianNative.postMessage(s); } };",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        ucc.add(NativeBridge.shared, name: "yanjianNative")
        cfg.userContentController = ucc
        cfg.allowsInlineMediaPlayback = true
        webView = WKWebView(frame: .zero, configuration: cfg)
        super.init(nibName: nibNameOrNil, bundle: nibBundleOrNil)
        NativeBridge.shared.mainWebView = webView
        NativeBridge.shared.presenter = self
        NotificationBridge.shared.mainWebView = webView
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        NotificationBridge.shared.register()
        LoopbackServer.shared.start()
        webView.backgroundColor = .white
        webView.isOpaque = true
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])
        #if YANJIAN_QA_DRIVER
        LoopbackServer.qaEvaluator = { [weak self] expr, done in
            self?.webView.callAsyncJavaScript(expr, arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .success(let val): done(val, nil)
                case .failure(let err): done(nil, err.localizedDescription)
                }
            }
        }
        #endif
        loadLocalPage()
    }

    private func loadLocalPage() {
        guard let url = URL(string: LoopbackServer.origin + "/index.html") else { return }
        webView.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if LoopbackServer.origin == "\(url.scheme ?? "")://\(url.host ?? ""):\(url.port ?? 0)", url.scheme == "http" {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "about" {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if url.scheme?.lowercased() == "https" {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme?.lowercased() == "https" {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard !didInitialLoad else { return }
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && (ns.code == -1004 || ns.code == -1005 || ns.code == -1009) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                guard let self = self, !self.didInitialLoad else { return }
                self.didInitialLoad = true
                self.loadLocalPage()
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        didInitialLoad = true
        NotificationBridge.shared.applyPendingTarget()
    }

    func presentOAuth(authorizeUrl: String, callbackUrlPrefix: String) async throws -> [String: Any] {
        return try await withCheckedThrowingContinuation { cont in
            DispatchQueue.main.async { [weak self] in
                guard let self = self else {
                    cont.resume(throwing: BridgeError(code: "user_denied"))
                    return
                }
                if let old = self.oauthVC {
                    old.finish(.failure(BridgeError(code: "cancelled")))
                }
                let vc = OAuthModalViewController(authorizeUrl: authorizeUrl, callbackPrefix: callbackUrlPrefix)
                self.oauthVC = vc
                vc.onFinish = { [weak self] result in
                    self?.oauthVC = nil
                    switch result {
                    case .success(let data): cont.resume(returning: data)
                    case .failure(let err): cont.resume(throwing: err)
                    }
                }
                self.present(vc, animated: true)
            }
        }
    }
}

final class OAuthModalViewController: UIViewController, WKNavigationDelegate {
    private let authorizeUrl: String
    private let callbackPrefix: String
    var onFinish: ((Result<[String: Any], Error>) -> Void)?
    private(set) var finished = false
    private var oauthWebView: WKWebView!

    init(authorizeUrl: String, callbackPrefix: String) {
        self.authorizeUrl = authorizeUrl
        self.callbackPrefix = callbackPrefix
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        isModalInPresentation = true
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white

        let header = UIView()
        header.backgroundColor = .white
        header.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(header)

        let title = UILabel()
        title.text = "登录 GitHub 授权"
        title.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        title.textColor = UIColor(red: 0.08, green: 0.13, blue: 0.2, alpha: 1)
        title.translatesAutoresizingMaskIntoConstraints = false
        header.addSubview(title)

        let cancel = UIButton(type: .system)
        cancel.setTitle("取消", for: .normal)
        cancel.titleLabel?.font = UIFont.systemFont(ofSize: 15, weight: .medium)
        cancel.addTarget(self, action: #selector(onCancel), for: .touchUpInside)
        cancel.translatesAutoresizingMaskIntoConstraints = false
        header.addSubview(cancel)

        let line = UIView()
        line.backgroundColor = UIColor(white: 0.88, alpha: 1)
        line.translatesAutoresizingMaskIntoConstraints = false
        header.addSubview(line)

        oauthWebView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        oauthWebView.navigationDelegate = self
        oauthWebView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(oauthWebView)

        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            header.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            header.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            header.heightAnchor.constraint(equalToConstant: 52),

            title.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 16),
            title.centerYAnchor.constraint(equalTo: header.centerYAnchor),

            cancel.trailingAnchor.constraint(equalTo: header.trailingAnchor, constant: -12),
            cancel.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            cancel.heightAnchor.constraint(equalToConstant: 40),

            line.leadingAnchor.constraint(equalTo: header.leadingAnchor),
            line.trailingAnchor.constraint(equalTo: header.trailingAnchor),
            line.bottomAnchor.constraint(equalTo: header.bottomAnchor),
            line.heightAnchor.constraint(equalToConstant: 0.5),

            oauthWebView.topAnchor.constraint(equalTo: header.bottomAnchor),
            oauthWebView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            oauthWebView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            oauthWebView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])

        if let url = URL(string: authorizeUrl) {
            oauthWebView.load(URLRequest(url: url))
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 285) { [weak self] in
            guard let self = self, !self.finished else { return }
            self.finish(.failure(BridgeError(code: "timeout")))
        }
    }

    @objc private func onCancel() {
        finish(.failure(BridgeError(code: "user_denied")))
    }

    private func isCallback(_ s: String) -> Bool {
        guard s.hasPrefix(callbackPrefix) else { return false }
        let rest = String(s.dropFirst(callbackPrefix.count))
        return rest.isEmpty || rest.hasPrefix("?") || rest.hasPrefix("/") || rest.hasPrefix("#")
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        let s = url.absoluteString
        if isCallback(s) {
            decisionHandler(.cancel)
            finish(.success(["callbackUrl": s]))
            return
        }
        if url.scheme?.lowercased() == "https", url.host?.lowercased() == "github.com" {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if url.scheme?.lowercased() == "https" {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
    }

    func finish(_ result: Result<[String: Any], Error>) {
        guard !finished else { return }
        finished = true
        oauthWebView?.stopLoading()
        let cb = onFinish
        onFinish = nil
        dismiss(animated: true) {
            cb?(result)
        }
    }
}

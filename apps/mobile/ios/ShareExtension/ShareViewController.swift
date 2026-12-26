import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
    private let statusLabel = UILabel()
    private let urlLabel = UILabel()
    private let copyButton = UIButton(type: .system)
    private let doneButton = UIButton(type: .system)
    private var shareUrls: [String] = []
    private var didFinish = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.96, green: 0.97, blue: 0.99, alpha: 1.0)
        view.accessibilityIdentifier = "yanjian-share-ext-root"

        let card = UIView()
        card.backgroundColor = .white
        card.layer.cornerRadius = 18
        card.layer.borderWidth = 1
        card.layer.borderColor = UIColor(white: 0.88, alpha: 1).cgColor
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        let titleLabel = UILabel()
        titleLabel.text = "研笺"
        titleLabel.font = .boldSystemFont(ofSize: 22)
        titleLabel.textColor = UIColor(red: 0.08, green: 0.13, blue: 0.2, alpha: 1)
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(titleLabel)

        statusLabel.text = "正在读取链接…"
        statusLabel.font = .systemFont(ofSize: 15, weight: .medium)
        statusLabel.textColor = UIColor(red: 0.13, green: 0.34, blue: 0.86, alpha: 1)
        statusLabel.numberOfLines = 0
        statusLabel.accessibilityIdentifier = "share-ext-status"
        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(statusLabel)

        urlLabel.font = .systemFont(ofSize: 13)
        urlLabel.textColor = .secondaryLabel
        urlLabel.numberOfLines = 3
        urlLabel.accessibilityIdentifier = "share-ext-url"
        urlLabel.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(urlLabel)

        copyButton.setTitle("复制链接", for: .normal)
        copyButton.titleLabel?.font = .boldSystemFont(ofSize: 16)
        copyButton.backgroundColor = UIColor(red: 0.93, green: 0.96, blue: 1.0, alpha: 1.0)
        copyButton.setTitleColor(UIColor(red: 0.13, green: 0.34, blue: 0.86, alpha: 1.0), for: .normal)
        copyButton.layer.cornerRadius = 10
        copyButton.accessibilityIdentifier = "share-ext-copy"
        copyButton.isHidden = true
        copyButton.addTarget(self, action: #selector(copyLinks), for: .touchUpInside)

        doneButton.setTitle("完成", for: .normal)
        doneButton.titleLabel?.font = .boldSystemFont(ofSize: 16)
        doneButton.backgroundColor = UIColor(red: 0.13, green: 0.34, blue: 0.86, alpha: 1)
        doneButton.setTitleColor(.white, for: .normal)
        doneButton.layer.cornerRadius = 10
        doneButton.accessibilityIdentifier = "share-ext-done"
        doneButton.addTarget(self, action: #selector(closeNow), for: .touchUpInside)

        let buttonStack = UIStackView(arrangedSubviews: [copyButton, doneButton])
        buttonStack.axis = .vertical
        buttonStack.spacing = 10
        buttonStack.distribution = .fill
        buttonStack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(buttonStack)

        copyButton.heightAnchor.constraint(equalToConstant: 46).isActive = true
        doneButton.heightAnchor.constraint(equalToConstant: 46).isActive = true

        NSLayoutConstraint.activate([
            card.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            card.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            titleLabel.topAnchor.constraint(equalTo: card.topAnchor, constant: 22),
            titleLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            statusLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 14),
            statusLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            statusLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
            urlLabel.topAnchor.constraint(equalTo: statusLabel.bottomAnchor, constant: 10),
            urlLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            urlLabel.trailingAnchor.constraint(equalTo: statusLabel.trailingAnchor),
            buttonStack.topAnchor.constraint(equalTo: urlLabel.bottomAnchor, constant: 20),
            buttonStack.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            buttonStack.trailingAnchor.constraint(equalTo: statusLabel.trailingAnchor),
            buttonStack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -20),
        ])

        collectAndPersist()
    }

    private func collectAndPersist() {
        let providers: [NSItemProvider] = (extensionContext?.inputItems ?? [])
            .compactMap { $0 as? NSExtensionItem }
            .flatMap { $0.attachments ?? [] }
        let group = DispatchGroup()
        let lock = NSLock()
        var collected: [String] = []

        for provider in providers {
            for typeId in [UTType.url.identifier, UTType.plainText.identifier] where provider.hasItemConformingToTypeIdentifier(typeId) {
                group.enter()
                provider.loadItem(forTypeIdentifier: typeId, options: nil) { item, _ in
                    defer { group.leave() }
                    var text = ""
                    if let url = item as? URL { text = url.absoluteString }
                    else if let str = item as? String { text = str }
                    else if let data = item as? Data { text = String(data: data, encoding: .utf8) ?? "" }
                    let urls = ShareQueueStore.extractUrls(from: text)
                    if !urls.isEmpty {
                        lock.lock()
                        for u in urls where !collected.contains(u) { collected.append(u) }
                        lock.unlock()
                    }
                }
                break
            }
        }

        group.notify(queue: .main) { [weak self] in
            guard let self else { return }
            self.handleShareUrls(collected.filter { $0.hasPrefix("https://") })
        }
    }

    func handleShareUrls(_ clean: [String]) {
        shareUrls = clean
        if clean.isEmpty {
            statusLabel.text = "未识别到 https 链接。可直接打开研笺，在收件箱粘贴链接投递。"
            urlLabel.text = ""
            copyButton.isHidden = true
            return
        }
        urlLabel.text = clean.joined(separator: "\n")
        if ShareQueueStore.isAvailable {
            let added = ShareQueueStore.append(urls: clean)
            statusLabel.text = added > 0
                ? "已保存到研笺投递队列（共 \(ShareQueueStore.pendingCount()) 条待投递）"
                : "链接已在研笺投递队列中"
            copyButton.isHidden = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) { [weak self] in self?.closeNow() }
        } else {
            statusLabel.text = "当前签名不含共享目录权限，无法直接写入研笺。请点下方「复制链接」，再到研笺收件箱粘贴投递。"
            copyButton.isHidden = false
            copyButton.setTitle("复制链接", for: .normal)
        }
    }

    @objc private func copyLinks() {
        guard !shareUrls.isEmpty else { return }
        UIPasteboard.general.string = shareUrls.joined(separator: "\n")
        copyButton.setTitle("已复制", for: .normal)
        statusLabel.text = "已复制！请打开研笺，在收件箱「链接快速投递」框粘贴并点「投递」。"
    }

    @objc private func closeNow() {
        if didFinish { return }
        didFinish = true
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
}

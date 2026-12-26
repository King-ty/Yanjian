import XCTest

final class YanjianShareUITests: XCTestCase {
    private let loopbackEvalURL = URL(string: "http://127.0.0.1:48217/__qa_eval__")!
    private let appBundleId = "app.yanjian.mobile"
    private let configPath = "/tmp/yj-share-qa-config.json"

    @discardableResult
    private func httpEval(_ body: String, timeout: TimeInterval = 25) throws -> Any? {
        let sem = DispatchSemaphore(value: 0)
        var outData: Data?
        var outErr: Error?
        var req = URLRequest(url: loopbackEvalURL)
        req.httpMethod = "POST"
        req.setValue(body.data(using: .utf8)!.base64EncodedString(), forHTTPHeaderField: "X-Yanjian-Qa-Expr")
        req.timeoutInterval = timeout
        URLSession.shared.dataTask(with: req) { data, _, err in
            outData = data
            outErr = err
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + timeout + 5)
        if let err = outErr { throw err }
        guard let data = outData else { throw NSError(domain: "QAHarness", code: 1, userInfo: [NSLocalizedDescriptionKey: "empty response"]) }
        return try JSONSerialization.jsonObject(with: data, options: [.allowFragments])
    }

    private func waitLoopback(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if let v = try? httpEval("return !!window.YanjianNative;", timeout: 3) as? Bool, v {
                return true
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return false
    }

    private func shareUrl() -> String {
        if let data = try? Data(contentsOf: URL(fileURLWithPath: configPath)),
           let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
           let u = obj["url"] as? String, !u.isEmpty {
            return u
        }
        return "https://example.com/ios-share-ext-fallback"
    }

    private func addShot(_ name: String, app: XCUIApplication) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func findShareAppIcon(in app: XCUIApplication) -> XCUIElement? {
        let predicates = [
            NSPredicate(format: "label == '研笺' OR label BEGINSWITH '研笺'"),
            NSPredicate(format: "identifier == '研笺' OR identifier CONTAINS 'yanjian.mobile.ShareExtension'"),
        ]
        for pred in predicates {
            let matches = app.descendants(matching: .any).matching(pred)
            let count = min(matches.count, 20)
            for i in 0..<count {
                let el = matches.element(boundBy: i)
                if el.exists && el.isHittable {
                    let f = el.frame
                    if f.width > 30 && f.height > 30 {
                        return el
                    }
                }
            }
        }
        return nil
    }

    private func dumpButtons(_ tag: String, apps: [XCUIApplication]) {
        var lines: [String] = []
        for a in apps {
            for b in a.buttons.allElementsBoundByIndex.prefix(80) {
                if b.exists {
                    lines.append("\(b.label)[\(b.identifier)]@\(Int(b.frame.origin.x)),\(Int(b.frame.origin.y))")
                }
            }
        }
        print("BTN_DUMP_\(tag)=" + lines.joined(separator: " | "))
    }

    func testShareFromSafariShareSheetToInbox() throws {
        let targetUrl = shareUrl()
        let marker = targetUrl.components(separatedBy: "/").last ?? targetUrl
        print("SHARE_QA_TARGET_URL=" + targetUrl)

        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        safari.activate()
        Thread.sleep(forTimeInterval: 3)

        // iOS 26/27 compact Safari toolbar: share action lives inside bottom-left page menu button.
        // Tap the leftmost pill-area menu button at bottom-left (x between 65 and 140 pt, y > 740 pt).
        var menuBtn: XCUIElement? = nil
        for b in safari.buttons.allElementsBoundByIndex {
            if b.exists && b.isHittable {
                let f = b.frame
                if f.minY > 730 && f.minX >= 45 && f.midX < 160 {
                    if menuBtn == nil || f.minX < menuBtn!.frame.minX {
                        menuBtn = b
                    }
                }
            }
        }
        if let m = menuBtn {
            print("SAFARI_MENU_BTN label=\(m.label) id=\(m.identifier) frame=\(m.frame)")
            m.tap()
        } else {
            safari.coordinate(withNormalizedOffset: CGVector(dx: 0.19, dy: 0.93)).tap()
        }
        Thread.sleep(forTimeInterval: 1.8)
        dumpButtons("after_page_menu", apps: [safari, sb])
        addShot("ios-share-01-safari-menu-open", app: safari)

        // Find Share action in opened menu (could be in safari or springboard menu window).
        let sharePred = NSPredicate(format: "label == '分享' OR label == 'Share' OR label == '共享' OR label BEGINSWITH '分享 ' OR label BEGINSWITH 'Share '")
        var shareAction: XCUIElement? = nil
        for host in [safari, sb] {
            let cands = host.buttons.matching(sharePred)
            for b in cands.allElementsBoundByIndex.prefix(10) {
                if b.exists && b.isHittable { shareAction = b; break }
            }
            if shareAction != nil { break }
        }
        if shareAction == nil {
            // Also check staticText rows in menu sheets and tap their parent cell/button via coordinate center
            for host in [safari, sb] {
                let texts = host.staticTexts.matching(sharePred)
                for t in texts.allElementsBoundByIndex.prefix(10) where t.exists {
                    let f = t.frame
                    if f.midY > 150 && f.midY < 750 {
                        print("SHARE_QA_TAP_TEXT_LABEL frame=\(f)")
                        t.tap()
                        shareAction = t
                        break
                    }
                }
            }
        }
        if let sa = shareAction {
            print("SHARE_QA_MENU_SHARE_TAP label=\(sa.label)")
            sa.tap()
        } else {
            dumpButtons("menu_no_share_found", apps: [safari, sb])
            XCTFail("Share action not found in Safari page menu")
            return
        }
        Thread.sleep(forTimeInterval: 3)

        var found = findShareAppIcon(in: sb) ?? findShareAppIcon(in: safari)
        if found == nil {
            addShot("ios-share-02-sheet-before-more", app: sb)
            dumpButtons("share_sheet_first", apps: [sb, safari])
            let morePred = NSPredicate(format: "label == 'More' OR label == '更多' OR label BEGINSWITH 'More' OR label BEGINSWITH '更多'")
            for host in [sb, safari] {
                let moreBtn = host.buttons.matching(morePred).firstMatch
                if moreBtn.exists && moreBtn.isHittable { moreBtn.tap(); break }
            }
            Thread.sleep(forTimeInterval: 2)
            let switches = sb.switches.matching(NSPredicate(format: "label CONTAINS '研笺'"))
            if switches.count > 0 {
                let sw = switches.firstMatch
                if sw.exists && (sw.value as? String) == "0" { sw.tap() }
                Thread.sleep(forTimeInterval: 0.8)
            }
            let doneButtons = sb.buttons.matching(NSPredicate(format: "label == 'Done' OR label == '完成'"))
            if doneButtons.count > 0 && doneButtons.firstMatch.isHittable {
                doneButtons.firstMatch.tap()
                Thread.sleep(forTimeInterval: 1.5)
            }
            found = findShareAppIcon(in: sb) ?? findShareAppIcon(in: safari)
        }

        guard let icon = found else {
            dumpButtons("share_sheet_icon_missing", apps: [sb, safari])
            addShot("ios-share-02-sheet-icon-missing", app: sb)
            XCTFail("研笺 share extension icon not found in system share sheet")
            return
        }
        addShot("ios-share-02-share-sheet-with-icon", app: sb)
        print("SHARE_QA_ICON_TAP label=\(icon.label) frame=\(icon.frame)")
        icon.tap()

        let statusPred = NSPredicate(format: "label CONTAINS '已保存到研笺投递队列' OR label CONTAINS '链接已在研笺投递队列中'")
        let deadlineSaved = Date().addingTimeInterval(12)
        var savedOk = false
        while Date() < deadlineSaved {
            if sb.staticTexts.matching(statusPred).firstMatch.exists || safari.staticTexts.matching(statusPred).firstMatch.exists || sb.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'share-ext-status'")).firstMatch.exists {
                savedOk = true
                break
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        addShot("ios-share-03-extension-saved", app: sb)
        guard savedOk else {
            XCTFail("Share Extension did not show saved-to-queue status")
            return
        }
        print("SHARE_QA_EXTENSION_SAVED_OK")

        Thread.sleep(forTimeInterval: 2.2)
        let doneBtn = sb.buttons["完成"]
        if doneBtn.exists && doneBtn.isHittable { doneBtn.tap() }
        let doneAlt = safari.buttons["完成"]
        if doneAlt.exists && doneAlt.isHittable { doneAlt.tap() }

        let app = XCUIApplication(bundleIdentifier: appBundleId)
        app.activate()
        XCTAssertTrue(waitLoopback(timeout: 25), "Main app loopback not ready after switching back")

        _ = try httpEval("location.hash = '#inbox'; return true;")
        let markerJs = marker.replacingOccurrences(of: "'", with: "")
        let inboxDeadline = Date().addingTimeInterval(50)
        var appeared = false
        while Date() < inboxDeadline {
            if let t = try? httpEval("return document.body.innerText;") as? String, t.contains(markerJs) {
                appeared = true
                break
            }
            Thread.sleep(forTimeInterval: 2)
        }
        guard appeared else {
            addShot("ios-share-04-inbox-missing-candidate", app: app)
            XCTFail("Shared URL candidate did not appear in main app inbox UI")
            return
        }
        addShot("ios-share-04-inbox-with-shared-candidate", app: app)

        let countJs = "return document.body.innerHTML.split('\(markerJs)').length - 1;"
        let c1 = ((try? httpEval(countJs)) as? Int) ?? 0
        Thread.sleep(forTimeInterval: 6)
        let c2 = ((try? httpEval(countJs)) as? Int) ?? 0
        print("SHARE_QA_INBOX_MARKER_COUNTS=\(c1)->\(c2)")
        XCTAssertGreaterThan(c1, 0)
        XCTAssertEqual(c1, c2, "Shared candidate count should be stable")
        print("SHARE_QA_TEST_PASSED")
    }
}

import XCTest

final class YanjianNotifUITests: XCTestCase {
    private let loopbackEvalURL = URL(string: "http://127.0.0.1:48217/__qa_eval__")!
    private let appBundleId = "app.yanjian.mobile"

    @discardableResult
    private func httpEval(_ body: String, timeout: TimeInterval = 25) throws -> Any? {
        let sem = DispatchSemaphore(value: 0)
        var outData: Data?
        var outErr: Error?
        var req = URLRequest(url: loopbackEvalURL)
        req.httpMethod = "POST"
        req.httpBody = nil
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

    private func bridge(_ command: String, args: [String: Any]) throws -> [String: Any] {
        let argsJson = String(data: try JSONSerialization.data(withJSONObject: args), encoding: .utf8)!
        let js = """
        const __r = await new Promise((resolve) => {
          const id = crypto.randomUUID();
          const to = setTimeout(() => { window.removeEventListener('yanjian-native-result', h); resolve({ __err: 'timeout' }); }, 30000);
          const h = (e) => { const d = e.detail; if (d && d.id === id) { clearTimeout(to); window.removeEventListener('yanjian-native-result', h); resolve(d.ok ? d.data : { __err: d.code }); } };
          window.addEventListener('yanjian-native-result', h);
          window.YanjianNative.postMessage(JSON.stringify({ v: 1, id, command: '\(command)', args: \(argsJson) }));
        });
        return __r;
        """
        let obj = try httpEval(js, timeout: 40)
        let dict = obj as? [String: Any] ?? [:]
        if let err = dict["__err"] as? String {
            throw NSError(domain: "BridgeError", code: 2, userInfo: [NSLocalizedDescriptionKey: "\(command) failed: \(err)"])
        }
        return dict
    }

    private func statusRaw() throws -> [String: Any] {
        return try bridge("notifications.status", args: [:])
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

    private func addShot(_ name: String, app: XCUIApplication) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testLocalNotificationsPermissionDeliveryDailyTapAndPersistence() throws {
        let app = XCUIApplication(bundleIdentifier: appBundleId)
        let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        app.launch()
        XCTAssertTrue(waitLoopback(timeout: 30), "Loopback QA endpoint did not become ready after app launch")

        // 1. Settings card renders; permission initially off; real tap on our button + real SpringBoard Allow tap.
        _ = try httpEval("location.hash = '#settings'; return true;")
        Thread.sleep(forTimeInterval: 1.5)
        let cardRendered = (try? httpEval("return document.querySelector('[data-testid=\"notifications-section\"]') !== null;")) as? Bool ?? false
        XCTAssertTrue(cardRendered, "Notification settings card should render on mobile")

        let stBefore = try statusRaw()
        print("NOTIF_QA_STATUS_BEFORE=" + String(data: (try! JSONSerialization.data(withJSONObject: stBefore)), encoding: .utf8)!)

        let rectObj = try httpEval("""
        const el = [...document.querySelectorAll('button')].find(b => b.textContent.includes('开启通知权限'));
        if (!el) return { ok: false };
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { ok: r.top > 70 && r.bottom < window.innerHeight - 90, x: (r.left + r.width / 2) / window.innerWidth, y: (r.top + r.height / 2) / window.innerHeight };
        """) as? [String: Any] ?? [:]
        XCTAssertEqual(rectObj["ok"] as? Bool, true, "开启通知权限 button should be scrolled into visible viewport")
        let nx = rectObj["x"] as? Double ?? 0.5
        let ny = rectObj["y"] as? Double ?? 0.5
        app.coordinate(withNormalizedOffset: CGVector(dx: nx, dy: ny)).tap()
        Thread.sleep(forTimeInterval: 1.5)

        var permEnabled = false
        var allowTapped = 0
        let permDeadline = Date().addingTimeInterval(20)
        while Date() < permDeadline {
            if let st = try? statusRaw(), let en = st["permissionEnabled"] as? Bool, en {
                permEnabled = true
                break
            }
            if sb.buttons["允许"].exists {
                sb.buttons["允许"].tap()
                allowTapped += 1
                Thread.sleep(forTimeInterval: 1.0)
                continue
            } else if sb.buttons["Allow"].exists {
                sb.buttons["Allow"].tap()
                allowTapped += 1
                Thread.sleep(forTimeInterval: 1.0)
                continue
            }
            Thread.sleep(forTimeInterval: 0.8)
        }
        XCTAssertTrue(permEnabled, "permissionEnabled must be true after real permission request flow")
        print("NOTIF_QA_PERM_OK method=xcuitest_allow_tap allowTaps=" + String(allowTapped))
        addShot("ios-notif-permission-granted", app: app)

        // 2. UNTimeIntervalNotificationTrigger local notification: pending registration -> system delivered.
        let postFg = try bridge("notifications.postLocal", args: [
            "notifId": "ios-xc-fg", "title": "研笺收件箱有新候选",
            "body": "有 1 条新候选待过目（当前共 1 条待审）", "target": "#inbox",
        ])
        XCTAssertEqual(postFg["posted"] as? Bool, true)
        let stRightAfterPost = try statusRaw()
        let pendingIds = stRightAfterPost["pendingIds"] as? [String] ?? []
        print("NOTIF_QA_PENDING_AFTER_POST=" + (try! String(data: JSONSerialization.data(withJSONObject: pendingIds), encoding: .utf8)!))
        XCTAssertTrue(pendingIds.contains("ios-xc-fg"), "3s interval notification must be registered in pendingNotificationRequests")

        Thread.sleep(forTimeInterval: 3.6)
        let stAfterFg = try statusRaw()
        let deliveredFg = stAfterFg["deliveredIds"] as? [String] ?? []
        XCTAssertTrue(deliveredFg.contains("ios-xc-fg"), "System deliveredNotifications must contain local notification id")
        print("NOTIF_QA_FG_DELIVERED_OK")

        // 3. Real notification tap in Notification Center routes back into #inbox (from #settings).
        _ = try httpEval("location.hash = '#settings'; return true;")
        Thread.sleep(forTimeInterval: 1.0)
        XCTAssertEqual(try httpEval("return location.hash;") as? String, "#settings")

        let postTap = try bridge("notifications.postLocal", args: [
            "notifId": "ios-xc-tap", "title": "研笺收件箱有新候选",
            "body": "点按验证深链跳转专用测试", "target": "#inbox",
        ])
        XCTAssertEqual(postTap["posted"] as? Bool, true)
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 5), "App must reach background state before notification fires at +3s")
        Thread.sleep(forTimeInterval: 4.0) // allow 3s trigger to deliver while backgrounded

        let notifItem = sb.staticTexts.containing(NSPredicate(format: "label CONTAINS '点按验证深链跳转专用测试'")).firstMatch
        var openedNC = notifItem.exists
        for _ in 0..<3 where !openedNC {
            let bar = sb.statusBars.element
            let start = bar.exists ? bar.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)) : sb.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.02))
            let end = sb.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.65))
            start.press(forDuration: 0.15, thenDragTo: end, withVelocity: XCUIGestureVelocity(600), thenHoldForDuration: 0.2)
            Thread.sleep(forTimeInterval: 2.0)
            openedNC = notifItem.exists
        }
        let ncShot = XCTAttachment(screenshot: sb.screenshot())
        ncShot.name = "ios-notification-center"
        ncShot.lifetime = .keepAlways
        add(ncShot)

        let ncHier = XCTAttachment(string: sb.debugDescription)
        ncHier.name = "springboard-hierarchy-at-nc"
        ncHier.lifetime = .keepAlways
        add(ncHier)
        XCTAssertTrue(notifItem.waitForExistence(timeout: 8), "Delivered local notification should be visible in Notification Center")
        print("NOTIF_QA_NOTIFICATION_IN_NC_FOUND")
        notifItem.tap()
        Thread.sleep(forTimeInterval: 3.0)

        var finalHash = (try? httpEval("return location.hash;")) as? String ?? ""
        let hashDeadline = Date().addingTimeInterval(12)
        while finalHash != "#inbox" && Date() < hashDeadline {
            Thread.sleep(forTimeInterval: 1.0)
            finalHash = (try? httpEval("return location.hash;")) as? String ?? ""
        }
        print("NOTIF_QA_HASH_AFTER_TAP=" + finalHash)
        XCTAssertEqual(finalHash, "#inbox", "Tapping real notification must route deep link to #inbox")
        addShot("ios-notif-after-real-tap-inbox", app: app)

        // 4. UNCalendarNotificationTrigger daily reminder: schedule -> persists across app.terminate -> fires at next minute -> cancel.
        let slotObj = try httpEval("const t = new Date(Math.ceil((Date.now() + 15000) / 60000) * 60000); return { hour: t.getHours(), minute: t.getMinutes() };") as? [String: Any] ?? [:]
        let hour = slotObj["hour"] as? Int ?? 12
        let minute = slotObj["minute"] as? Int ?? 0
        let dailySet = try bridge("notifications.setDailyReminder", args: ["enabled": true, "hour": hour, "minute": minute])
        XCTAssertEqual(dailySet["scheduled"] as? Bool, true)
        let stDailySet = try statusRaw()
        XCTAssertEqual(stDailySet["scheduledDaily"] as? Bool, true)
        XCTAssertTrue((stDailySet["pendingIds"] as? [String] ?? []).contains("yanjian.daily.reminder"))

        // Real process termination and relaunch via OS
        app.terminate()
        Thread.sleep(forTimeInterval: 2.0)
        app.launch()
        XCTAssertTrue(waitLoopback(timeout: 30), "Loopback not ready after app relaunch")
        let stAfterRelaunch = try statusRaw()
        print("NOTIF_QA_DAILY_AFTER_RELAUNCH_SCHEDULED=" + String(describing: stAfterRelaunch["scheduledDaily"]))
        XCTAssertEqual(stAfterRelaunch["scheduledDaily"] as? Bool, true)
        XCTAssertTrue((stAfterRelaunch["pendingIds"] as? [String] ?? []).contains("yanjian.daily.reminder"))
        print("NOTIF_QA_DAILY_PERSIST_OK")

        // Await real UNCalendarNotificationTrigger fire at next minute (up to 100s).
        var dailyFired = false
        let fireDeadline = Date().addingTimeInterval(100)
        while Date() < fireDeadline {
            if let st = try? statusRaw(), let ids = st["deliveredIds"] as? [String], ids.contains("yanjian.daily.reminder") {
                dailyFired = true
                let tmap = st["deliveredTargets"] as? [String: String] ?? [:]
                print("NOTIF_QA_DAILY_FIRED_TARGET=" + (tmap["yanjian.daily.reminder"] ?? "nil"))
                XCTAssertEqual(tmap["yanjian.daily.reminder"], "#inbox")
                break
            }
            Thread.sleep(forTimeInterval: 3.0)
        }
        XCTAssertTrue(dailyFired, "UNCalendarNotificationTrigger daily reminder must fire and be delivered by system")
        print("NOTIF_QA_DAILY_FIRED_OK")

        let dailyCancel = try bridge("notifications.setDailyReminder", args: ["enabled": false, "hour": hour, "minute": minute])
        XCTAssertEqual(dailyCancel["scheduled"] as? Bool, false)
        let stAfterCancel = try statusRaw()
        XCTAssertEqual(stAfterCancel["scheduledDaily"] as? Bool, false)
        XCTAssertFalse((stAfterCancel["pendingIds"] as? [String] ?? []).contains("yanjian.daily.reminder"))
        print("NOTIF_QA_DAILY_CANCEL_OK")

        print("ALL_IOS_NOTIFICATION_UITEST_ASSERTIONS_PASSED")
    }
}

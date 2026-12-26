# -*- coding: utf-8 -*-
"""HarmonyOS NEXT emulator local-notification QA helper (zero Mac mouse/keyboard events).

Only ever talks to an explicit loopback emulator hdc target (default 127.0.0.1:15555)
and refuses to run if that exact target is not present in `hdc list targets`.
Never touches physical devices and never sends CGEvent/System Events to macOS.

Usage examples (full verified walkthrough is documented in docs/testing.md section 8):
  python3 scripts/qa/harmony-notif-verify.py --self-check
  python3 scripts/qa/harmony-notif-verify.py text 开启通知权限
  python3 scripts/qa/harmony-notif-verify.py tap 1131 2578
  python3 scripts/qa/harmony-notif-verify.py scroll-to-text 开启通知权限
  python3 scripts/qa/harmony-notif-verify.py open-shade
  python3 scripts/qa/harmony-notif-verify.py shot harmony-notif-custom.jpeg
  python3 scripts/qa/harmony-notif-verify.py hilog YanjianNotify
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time

HDC = os.environ.get(
    "YANJIAN_HDC",
    "/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc",
)
EMULATOR = "/Applications/DevEco-Studio.app/Contents/tools/emulator/Emulator"
TARGET = os.environ.get("YANJIAN_HM_SIM_TARGET", "127.0.0.1:15555")
PKG = "app.yanjian.mobile"
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "test-results", "mobile-qa")


def assert_target_is_simulator():
    if not re.fullmatch(r"127\.0\.0\.1:\d+", TARGET):
        raise RuntimeError("Harmony QA target must be loopback 127.0.0.1:<port>, got " + TARGET)
    raw = subprocess.run([HDC, "list", "targets"], capture_output=True, text=True, timeout=20).stdout
    targets = [line.strip() for line in raw.splitlines() if line.strip() and line.strip() != "[Empty]"]
    if TARGET not in targets:
        raise RuntimeError("Simulator target %s not in hdc list targets: %r" % (TARGET, targets))
    return targets


def hdc(*args, timeout=30):
    out = subprocess.run([HDC, "-t", TARGET, *[str(a) for a in args]], capture_output=True, text=True, timeout=timeout)
    return out.stdout


def parse_bounds(b):
    m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", str(b))
    return tuple(int(x) for x in m.groups()) if m else (0, 0, 0, 0)


def layout_nodes():
    remote = "/data/local/tmp/yanjian-qa-layout.json"
    local = "/tmp/yanjian-qa-layout.json"
    hdc("shell", "uitest", "dumpLayout", "-p", remote)
    hdc("file", "recv", remote, local)
    with open(local, encoding="utf-8") as f:
        root = json.load(f)
    items = []

    def walk(node):
        a = node.get("attributes", node)
        items.append(
            {
                "type": a.get("type", ""),
                "text": str(a.get("text", "")),
                "bounds": parse_bounds(a.get("bounds", "")),
                "checked": a.get("checked", ""),
            }
        )
        for child in node.get("children", []) or []:
            walk(child)

    walk(root)
    return items


def on_screen(bounds):
    _, y1, _, y2 = bounds
    return y2 > 132 and y1 < 2760 and y2 > y1


def tap(x, y):
    hdc("shell", "uitest", "uiInput", "click", int(x), int(y))
    time.sleep(0.9)


def tap_node(item):
    x1, y1, x2, y2 = item["bounds"]
    tap((x1 + x2) // 2, (y1 + y2) // 2)


def shot(name):
    os.makedirs(OUT_DIR, exist_ok=True)
    remote = "/data/local/tmp/yanjian-qa-shot.jpeg"
    local = os.path.join(OUT_DIR, name)
    hdc("shell", "snapshot_display", "-f", remote)
    hdc("file", "recv", remote, local)
    return local


def hilog_matching(keyword, limit=30):
    # Note: -x and -z are mutually exclusive in HarmonyOS hilog; use plain -x and filter locally.
    out = hdc("shell", "hilog", "-x", timeout=25)
    return [line for line in out.splitlines() if keyword in line][-limit:]


def self_check():
    assert parse_bounds("[54,685][1202,905]") == (54, 685, 1202, 905)
    assert parse_bounds("bad") == (0, 0, 0, 0)
    assert on_screen((0, 2491, 252, 2666))
    assert on_screen((0, 2700, 252, 2800))
    assert not on_screen((0, 2800, 252, 2850))
    assert not on_screen((0, 0, 252, 120))
    print("self-check OK")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-check", action="store_true")
    parser.add_argument("cmd", nargs="?")
    parser.add_argument("args", nargs="*")
    ns = parser.parse_args()
    if ns.self_check:
        self_check()
        return
    if not ns.cmd:
        parser.error("provide a command or --self-check")
    assert_target_is_simulator()

    if ns.cmd == "layout":
        for it in layout_nodes():
            if on_screen(it["bounds"]) and (it["text"] or it["type"] in ("button", "checkBox", "spinButton")):
                print("%s\t%s\t%s\tchecked=%s" % (it["type"], it["text"], it["bounds"], it["checked"]))
    elif ns.cmd == "text":
        want = ns.args[0]
        hits = [it for it in layout_nodes() if want in it["text"] and on_screen(it["bounds"])]
        print(json.dumps(hits, ensure_ascii=False))
    elif ns.cmd == "tap":
        tap(int(ns.args[0]), int(ns.args[1]))
    elif ns.cmd == "tap-text":
        want = ns.args[0]
        hits = [it for it in layout_nodes() if it["text"] == want and on_screen(it["bounds"])]
        if not hits:
            raise SystemExit("node not found on screen: " + want)
        tap_node(hits[0])
    elif ns.cmd == "scroll-to-text":
        want = ns.args[0]
        for _ in range(12):
            hits = [it for it in layout_nodes() if want in it["text"] and on_screen(it["bounds"]) and it["bounds"][1] < 2300]
            if hits:
                print(json.dumps(hits, ensure_ascii=False))
                return
            hdc("shell", "uitest", "uiInput", "swipe", "628", "2050", "628", "800", "2000")
            time.sleep(1)
        raise SystemExit("text not reached by scrolling: " + want)
    elif ns.cmd == "open-shade":
        hdc("shell", "uitest", "uiInput", "swipe", "300", "8", "300", "1400", "1200")
        time.sleep(2)
    elif ns.cmd == "shot":
        print(shot(ns.args[0]))
    elif ns.cmd == "hilog":
        for line in hilog_matching(ns.args[0], int(ns.args[1]) if len(ns.args) > 1 else 30):
            print(line)
    elif ns.cmd == "start":
        hdc("shell", "aa", "start", "-a", "EntryAbility", "-b", PKG)
    else:
        raise SystemExit("unknown command: " + ns.cmd)


if __name__ == "__main__":
    main()

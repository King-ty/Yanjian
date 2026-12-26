# -*- coding: utf-8 -*-
"""Verify a Huawei-provisioned .p7b profile actually carries agent-reminder capability for Yanjian.

Why this exists: HarmonyOS `reminderAgentManager.publishReminder` fails with 1700002 unless the
installed HAP is signed with a Huawei `app_gallery` profile whose `app-services-capabilities`
contains `com.huawei.service.notification.agentreminder` (checked via system `VerifyCloudCapability`).
Local OpenHarmony `localSign` profiles (`issuer: pki_internal`) never pass that cloud check even if
the JSON field is added manually. Never sign Yanjian with another app's profile/cert (e.g. LifeLog).

Usage:
  python3 scripts/qa/harmony-agent-reminder-verify.py --self-check
  python3 scripts/qa/harmony-agent-reminder-verify.py --p7b /path/to/profile.p7b --udid <emulator-udid>

The full re-sign / install / force-stop fire walkthrough after Profile review passes is in docs/testing.md.
"""

import argparse
import base64
import json
import sys

CAP_KEY = "com.huawei.service.notification.agentreminder"
DEFAULT_BUNDLE = "app.yanjian.mobile"


def extract_profile_json(p7b_bytes):
    start = p7b_bytes.find(b'{"version-name"')
    if start < 0:
        start = p7b_bytes.find(b"{")
    if start < 0:
        raise ValueError("no embedded JSON profile object found in .p7b")
    text = p7b_bytes[start:].decode("utf-8", errors="ignore")
    obj, _ = json.JSONDecoder().raw_decode(text)
    if not isinstance(obj, dict):
        raise ValueError("profile JSON root is not an object")
    return obj


def check_profile(profile, bundle=DEFAULT_BUNDLE, udid=""):
    errors = []
    bi = profile.get("bundle-info") or {}
    bname = bi.get("bundle-name")
    if bname != bundle:
        errors.append(f"bundle-name mismatch: profile has {bname!r}, expected {bundle!r} (never reuse another app's profile)")
    caps = profile.get("app-services-capabilities") or {}
    if CAP_KEY not in caps:
        errors.append(f"missing app-services-capabilities[{CAP_KEY!r}] (open capability not enabled in profile)")
    issuer = profile.get("issuer", "")
    if issuer == "pki_internal":
        errors.append("issuer is pki_internal (local offline OpenHarmony profile); VerifyCloudCapability requires Huawei-issued profile")
    dev_ids = (profile.get("debug-info") or {}).get("device-ids") or []
    if profile.get("type") == "debug" and udid and dev_ids and udid not in dev_ids:
        errors.append("target UDID is not listed in profile debug-info.device-ids")
    info = {
        "bundleName": bname,
        "type": profile.get("type"),
        "issuer": issuer,
        "hasAgentReminderCapability": CAP_KEY in caps,
        "deviceIdCount": len(dev_ids),
    }
    return info, errors


def self_check():
    # 1. A valid synthetic Huawei-style debug profile passes structural check
    good = {
        "version-name": "2.0.0",
        "type": "debug",
        "issuer": "app_gallery",
        "bundle-info": {"bundle-name": DEFAULT_BUNDLE},
        "app-services-capabilities": {CAP_KEY: {}},
        "debug-info": {"device-ids": ["UDID_A", "UDID_B"]},
    }
    info, errs = check_profile(good, DEFAULT_BUNDLE, "UDID_A")
    assert errs == [], f"unexpected errors on valid profile: {errs}"
    assert info["hasAgentReminderCapability"] and info["issuer"] == "app_gallery"

    # 2. Missing capability fails
    _, errs2 = check_profile({"type": "debug", "issuer": "app_gallery", "bundle-info": {"bundle-name": DEFAULT_BUNDLE}}, DEFAULT_BUNDLE)
    assert any(CAP_KEY in e for e in errs2)

    # 3. Wrong bundle name (like reusing another app's profile) fails even with capability
    _, errs3 = check_profile(good, "app.timeflow.mobile")
    assert any("bundle-name mismatch" in e for e in errs3)

    # 4. Local pki_internal profile fails even if JSON field added manually (VerifyCloudCapability proven on emulator)
    _, errs4 = check_profile(dict(good, issuer="pki_internal"), DEFAULT_BUNDLE, "UDID_A")
    assert any("pki_internal" in e for e in errs4)

    # 5. UDID mismatch fails when device-ids list is present
    _, errs5 = check_profile(good, DEFAULT_BUNDLE, "UDID_OTHER")
    assert any("device-ids" in e for e in errs5)

    # 6. Extraction from fake DER-like wrapper bytes with trailing signature bytes parses cleanly via raw_decode
    blob = b"\x30\x82\x99\x99" + json.dumps(good, separators=(",", ":")).encode("utf-8") + b"\x00\xffSIGBYTES"
    assert extract_profile_json(blob) == good
    print("harmony-agent-reminder-verify self-check OK (6 assertions passed)")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--self-check", action="store_true")
    ap.add_argument("--p7b", help="Path to downloaded .p7b provisioning profile")
    ap.add_argument("--bundle", default=DEFAULT_BUNDLE)
    ap.add_argument("--udid", default="", help="Optional target device/simulator UDID to verify binding")
    args = ap.parse_args()
    if args.self_check:
        self_check()
        return 0
    if not args.p7b:
        ap.error("either --self-check or --p7b is required")
    raw = open(args.p7b, "rb").read()
    profile = extract_profile_json(raw)
    info, errors = check_profile(profile, args.bundle, args.udid)
    print(json.dumps(info, ensure_ascii=False, indent=2))
    if errors:
        print("PROFILE CHECK FAILED:", file=sys.stderr)
        for e in errors:
            print(" - " + e, file=sys.stderr)
        return 2
    print("PROFILE CHECK PASSED: profile can enable HarmonyOS agent reminders for " + args.bundle)
    return 0


if __name__ == "__main__":
    sys.exit(main())

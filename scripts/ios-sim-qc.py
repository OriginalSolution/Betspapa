#!/usr/bin/env python3
"""
iOS simulator smoke test and screenshots for Betspapa (GitHub Actions macOS runner).

Installs the unsigned simulator build on iPhone SE, iPhone Pro, iPhone Pro Max and iPad simulators,
runs against the production API (api.betspapa.com), opens each main screen through the
betspapa://open?route=... link, and takes screenshots. Fails when the app dies, a screen is blank,
or every screen looks the same (web content never loaded).

Usage: scripts/ios-sim-qc.py <path/to/App.app> <out-dir>
"""
import json
import os
import re
import subprocess
import sys
import time

BUNDLE = "com.betspapa.scores"
PROFILES = [
    # (label, device-type name patterns in priority order)
    ("iphone-se", [r"^iPhone SE \(3rd generation\)$", r"^iPhone SE"]),
    ("iphone-pro", [r"^iPhone 16 Pro$", r"^iPhone 15 Pro$", r"^iPhone 17 Pro$"]),
    ("iphone-pro-max", [r"^iPhone 16 Pro Max$", r"^iPhone 15 Pro Max$", r"^iPhone 17 Pro Max$"]),
    ("ipad-13", [r"^iPad Pro 13-inch", r"^iPad Pro \(12\.9-inch\)", r"^iPad Air 13-inch"]),
]
SCREENS = [
    ("1-today", None),
    ("2-picks", "/picks"),
    ("3-codes", "/codes"),
    ("4-trends", "/trends"),
    ("5-slips", "/slips"),
    ("6-settings", "/settings"),
]


def run(cmd, check=True, capture=True):
    print("+", " ".join(cmd), flush=True)
    result = subprocess.run(cmd, check=False, capture_output=capture, text=True)
    if check and result.returncode != 0:
        print(result.stdout, result.stderr)
        raise SystemExit(f"command failed: {' '.join(cmd)}")
    return result


def simctl_json(*args):
    return json.loads(run(["xcrun", "simctl", "list", *args, "-j"]).stdout)


def newest_ios_runtime():
    runtimes = [r for r in simctl_json("runtimes")["runtimes"] if r.get("platform") == "iOS" and r.get("isAvailable")]
    if not runtimes:
        raise SystemExit("no iOS simulator runtime")
    runtimes.sort(key=lambda r: [int(x) for x in re.findall(r"\d+", r["version"])])
    return runtimes[-1]


def pick_device_type(runtime, patterns):
    supported = runtime.get("supportedDeviceTypes") or simctl_json("devicetypes")["devicetypes"]
    for pattern in patterns:
        matches = [d for d in supported if re.search(pattern, d["name"])]
        if matches:
            return matches[-1]
    return None


def app_alive(udid):
    out = run(["xcrun", "simctl", "spawn", udid, "launchctl", "list"], check=False).stdout
    return f"UIKitApplication:{BUNDLE}" in out


def image_stats(path):
    try:
        from PIL import Image, ImageStat
    except ImportError:
        return None
    image = Image.open(path).convert("L").resize((90, 195))
    stat = ImageStat.Stat(image)
    return {"stddev": stat.stddev[0], "hash": "".join("1" if p > stat.mean[0] else "0" for p in image.resize((16, 16)).getdata())}


def main():
    app, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    runtime = newest_ios_runtime()
    print(f"runtime {runtime['name']} ({runtime['identifier']})")
    report = {"runtime": runtime["name"], "profiles": []}
    failures = []
    for label, patterns in PROFILES:
        device_type = pick_device_type(runtime, patterns)
        if not device_type:
            failures.append(f"{label}: no simulator device type")
            continue
        udid = run(["xcrun", "simctl", "create", f"bp-{label}", device_type["identifier"], runtime["identifier"]]).stdout.strip()
        row = {"profile": label, "device": device_type["name"], "screens": [], "ok": True}
        try:
            run(["xcrun", "simctl", "boot", udid])
            run(["xcrun", "simctl", "bootstatus", udid, "-b"])
            run(["xcrun", "simctl", "status_bar", udid, "override", "--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100", "--cellularBars", "4", "--wifiBars", "3"], check=False)
            run(["xcrun", "simctl", "install", udid, app])
            # Notifications stay at "not determined"; nothing is pre-granted.
            # First launch shows the alert walkthrough; capture it, then open each screen with a cold
            # relaunch. `simctl openurl` raises an "Open in Betspapa?" confirmation on current iOS, so
            # screens are opened with launch arguments (-openRoute) and the walkthrough is marked done
            # through the argument domain (-betspapa.alertSetupVersion / -betspapa.alertSetupFinished).
            run(["xcrun", "simctl", "launch", udid, BUNDLE])
            time.sleep(35)  # first launch: production fixtures and codes are several MB
            hashes = []
            for name, route in [("0-alerts", "-")] + SCREENS:
                if route != "-":
                    run(["xcrun", "simctl", "terminate", udid, BUNDLE], check=False)
                    time.sleep(1)
                    args = ["-betspapa.alertSetupVersion", "99", "-betspapa.alertSetupFinished", "YES"]
                    if route:
                        args += ["-openRoute", route]
                    run(["xcrun", "simctl", "launch", udid, BUNDLE] + args)
                    time.sleep(14)
                shot = os.path.join(out, f"{label}-{name}.png")
                run(["xcrun", "simctl", "io", udid, "screenshot", shot])
                alive = app_alive(udid)
                stats = image_stats(shot)
                entry = {"screen": name, "file": os.path.basename(shot), "alive": alive}
                if stats:
                    entry["stddev"] = round(stats["stddev"], 1)
                    if route != "-":
                        hashes.append(stats["hash"])
                    if stats["stddev"] < 6:
                        row["ok"] = False
                        failures.append(f"{label} {name}: screen looks blank (stddev {stats['stddev']:.1f})")
                if not alive:
                    row["ok"] = False
                    failures.append(f"{label} {name}: app is not running")
                row["screens"].append(entry)
            if hashes and len(set(hashes)) < 3:
                row["ok"] = False
                failures.append(f"{label}: screens do not change; the web app or navigation did not load")
        except SystemExit as error:
            row["ok"] = False
            failures.append(f"{label}: {error}")
        finally:
            logs = run(["xcrun", "simctl", "spawn", udid, "log", "show", "--last", "5m", "--predicate", 'process == "App"', "--style", "compact"], check=False).stdout
            with open(os.path.join(out, f"{label}-app.log"), "w") as handle:
                handle.write(logs[-200000:])
            run(["xcrun", "simctl", "shutdown", udid], check=False)
            run(["xcrun", "simctl", "delete", udid], check=False)
        report["profiles"].append(row)
    report["failures"] = failures
    with open(os.path.join(out, "report.json"), "w") as handle:
        json.dump(report, handle, indent=2)
    print(json.dumps(report, indent=2))
    if failures:
        raise SystemExit("iOS simulator QC failed:\n" + "\n".join(failures))


if __name__ == "__main__":
    main()

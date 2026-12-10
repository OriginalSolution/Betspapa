import Foundation
import UIKit
import UserNotifications
import Capacitor

/// iOS side of the "Watch" plugin the web app already calls (src/lib/deviceWatch.ts, src/App.tsx, src/lib/notify.ts).
/// Android runs an on-phone watcher; iOS does not allow one, so alerts come from the server over APNs
/// (server/apns.mjs). This plugin covers: notification permission, the APNs device token, test alerts,
/// in-app alerts, the alert-setup record, and opening the right screen when an alert is tapped.
/// Methods it does not implement (battery, exact alarms, Autostart) reject, and the web code already
/// treats a rejection as "not on this phone".
@objc(WatchPlugin)
public class WatchPlugin: CAPPlugin, CAPBridgedPlugin, NotificationHandlerProtocol {
    public let identifier = "WatchPlugin"
    public let jsName = "Watch"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pushToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "markSetup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scheduleTest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "present", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNotificationSound", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pull", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stashDevice", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pendingOpen", returnType: CAPPluginReturnPromise)
    ]

    static let tokenKey = "betspapa.apnsToken"
    static let tokenErrorKey = "betspapa.apnsError"
    private let stateKey = "betspapa.watchState"
    private let setupVersionKey = "betspapa.alertSetupVersion"
    private let setupFinishedKey = "betspapa.alertSetupFinished"
    private var pendingTarget: [String: String]?

    override public func load() {
        bridge?.notificationRouter.pushNotificationHandler = self
        NotificationCenter.default.addObserver(self, selector: #selector(didBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(willResignActive), name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(openedUrl(_:)), name: .capacitorOpenURL, object: nil)
        registerIfAllowed()
        // Simulator QC launches with `-openRoute /picks` (launch arguments only; not reachable by links or users).
        let args = ProcessInfo.processInfo.arguments
        if let at = args.firstIndex(of: "-openRoute"), at + 1 < args.count, args[at + 1].hasPrefix("/") {
            pendingTarget = ["route": args[at + 1]]
        }
    }

    /// betspapa://open?route=/codes (or route=codes&matchId=...) opens that screen. Used by links and simulator QC.
    @objc private func openedUrl(_ note: Notification) {
        guard let object = note.object as? [String: Any], let url = object["url"] as? URL, url.scheme == "betspapa",
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        var target: [String: String] = [:]
        for item in parts.queryItems ?? [] where ["route", "matchId", "trendId"].contains(item.name) {
            if let value = item.value, !value.isEmpty { target[item.name] = value }
        }
        guard !target.isEmpty else { return }
        pendingTarget = target
        notifyListeners("open", data: target)
    }

    @objc private func didBecomeActive() {
        registerIfAllowed()
        currentStatus { [weak self] status in
            self?.notifyListeners("resume", data: status)
        }
    }

    @objc private func willResignActive() {
        notifyListeners("pause", data: [:])
    }

    /// Asks APNs for a token when alerts are already allowed. The token arrives in AppDelegate.
    private func registerIfAllowed() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let ok = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional || settings.authorizationStatus == .ephemeral
            guard ok else { return }
            DispatchQueue.main.async {
                UIApplication.shared.registerForRemoteNotifications()
            }
        }
    }

    private func currentStatus(_ done: @escaping ([String: Any]) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            guard let self = self else { return }
            let permission: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral: permission = "granted"
            case .denied: permission = "denied"
            default: permission = "prompt"
            }
            let defaults = UserDefaults.standard
            done([
                "notifications": permission,
                // iOS has no battery whitelist or exact alarms; the setup flow skips those steps.
                "batteryUnrestricted": true,
                "exactAlarms": "unsupported",
                "watching": false,
                "liveCount": 0,
                "setupVersion": defaults.integer(forKey: self.setupVersionKey),
                "setupFinished": defaults.bool(forKey: self.setupFinishedKey),
                "lastPollAt": 0,
                "notificationSound": settings.soundSetting == .disabled ? "off" : "on",
                "soundBlocked": false
            ])
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        currentStatus { call.resolve($0) }
    }

    @objc func requestNotifications(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, _ in
            if granted {
                DispatchQueue.main.async {
                    UIApplication.shared.registerForRemoteNotifications()
                }
            }
            self?.currentStatus { call.resolve($0) }
        }
    }

    @objc func pushToken(_ call: CAPPluginCall) {
        let defaults = UserDefaults.standard
        let token = defaults.string(forKey: WatchPlugin.tokenKey) ?? ""
        var result: [String: Any] = ["token": token, "enabled": true]
        if token.isEmpty, let error = defaults.string(forKey: WatchPlugin.tokenErrorKey), !error.isEmpty {
            result["error"] = error
        }
        if token.isEmpty { registerIfAllowed() }
        call.resolve(result)
    }

    @objc func markSetup(_ call: CAPPluginCall) {
        let defaults = UserDefaults.standard
        defaults.set(call.getInt("version") ?? 0, forKey: setupVersionKey)
        defaults.set(call.getBool("finished") ?? false, forKey: setupFinishedKey)
        currentStatus { call.resolve($0) }
    }

    private func titleFor(kind: String) -> String {
        switch kind {
        case "red": return "Red card (test)"
        case "var": return "VAR check (test)"
        case "penalty": return "Penalty (test)"
        default: return "Goal! (test)"
        }
    }

    /// A local alert about 10 seconds later, so the user can close the app and see one arrive.
    @objc func scheduleTest(_ call: CAPPluginCall) {
        let content = UNMutableNotificationContent()
        content.title = titleFor(kind: call.getString("kind") ?? "goal")
        content.body = "This is how Betspapa alerts look on this iPhone."
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 10, repeats: false)
        let request = UNNotificationRequest(identifier: "betspapa-test-\(Date().timeIntervalSince1970)", content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(request) { error in
            if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
        }
    }

    /// An alert the web app raised while it is open.
    @objc func present(_ call: CAPPluginCall) {
        guard let raw = call.getString("payload"), let data = raw.data(using: .utf8),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            call.reject("payload is required")
            return
        }
        let content = UNMutableNotificationContent()
        content.title = (json["title"] as? String) ?? "Betspapa"
        content.body = (json["body"] as? String) ?? ""
        content.sound = .default
        var info: [String: String] = [:]
        for key in ["matchId", "trendId", "route", "kind"] {
            if let value = json[key] as? String, !value.isEmpty { info[key] = value }
        }
        content.userInfo = info
        if let match = json["matchId"] as? String, !match.isEmpty { content.threadIdentifier = match }
        let id = (json["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) { error in
            if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
        }
    }

    /// iOS keeps alert sound per app in Settings. Opens Betspapa's notification settings.
    @objc func openNotificationSound(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let target: String
            if #available(iOS 16.0, *) {
                target = UIApplication.openNotificationSettingsURLString
            } else {
                target = UIApplication.openSettingsURLString
            }
            if let url = URL(string: target) { UIApplication.shared.open(url) }
            self.currentStatus { call.resolve($0) }
        }
    }

    /// The web app's watcher state. iOS has no on-phone watcher, so it is only kept for pull().
    @objc func sync(_ call: CAPPluginCall) {
        if let patch = call.getString("patch") { UserDefaults.standard.set(patch, forKey: stateKey) }
        call.resolve()
    }

    @objc func pull(_ call: CAPPluginCall) {
        call.resolve(["state": UserDefaults.standard.string(forKey: stateKey) ?? "{}"])
    }

    @objc func stashDevice(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func pendingOpen(_ call: CAPPluginCall) {
        let target = pendingTarget ?? [:]
        pendingTarget = nil
        call.resolve(target)
    }

    // MARK: NotificationHandlerProtocol (server pushes)

    public func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        if #available(iOS 14.0, *) {
            return [.banner, .list, .sound]
        }
        return [.alert, .sound]
    }

    public func didReceive(response: UNNotificationResponse) {
        let info = response.notification.request.content.userInfo
        var target: [String: String] = [:]
        for key in ["route", "matchId", "trendId"] {
            if let value = info[key] as? String, !value.isEmpty { target[key] = value }
        }
        if (info["kind"] as? String) == "slip", target["route"] == nil { target["route"] = "slip" }
        guard !target.isEmpty else { return }
        pendingTarget = target
        notifyListeners("open", data: target)
    }
}

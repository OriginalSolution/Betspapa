import UIKit
import Capacitor

/// Registers the app's own native plugin and keeps the web view edge to edge (notch and Dynamic Island
/// are handled in CSS with env(safe-area-inset-*), see src/styles.css).
class BetspapaViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WatchPlugin())
        view.backgroundColor = UIColor(red: 7 / 255, green: 8 / 255, blue: 12 / 255, alpha: 1)
        webView?.isOpaque = false
        webView?.backgroundColor = view.backgroundColor
        webView?.scrollView.backgroundColor = view.backgroundColor
    }
}

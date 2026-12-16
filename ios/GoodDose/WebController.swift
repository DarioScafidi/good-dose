import UIKit
import WebKit

/// Possiede la WKWebView del sito e decide dove si apre ogni navigazione.
@MainActor
final class WebController: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    static let home = URL(string: "https://darioscafidi.github.io/good-dose/")!

    @Published private(set) var failed = false

    let webView: WKWebView
    private var started = false
    private let scriptProxy: ScriptMessageProxy
    private var lastHaptic: TimeInterval = 0

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default() // persistente: localStorage sopravvive ai riavvii
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        // Il sito cerca "GoodDoseApp" nello user agent. "Mobile/15E148" è il suffisso
        // predefinito di WKWebView: lo teniamo perché i siti (YouTube) riconoscano il telefono.
        config.applicationNameForUserAgent = "Mobile/15E148 GoodDoseApp/1.0"

        // Niente zoom: forziamo il viewport (WKWebView rispetta user-scalable=no).
        let noZoom = """
        (function () {
          var m = document.querySelector('meta[name="viewport"]');
          if (!m) { m = document.createElement('meta'); m.name = 'viewport'; document.head.appendChild(m); }
          m.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
        })();
        """
        config.userContentController.addUserScript(
            WKUserScript(source: noZoom, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        )

        // Ponte per la vibrazione: window.webkit.messageHandlers.gooddose.postMessage({haptic: "..."}).
        // Il proxy tiene un riferimento weak, così userContentController non trattiene il controller.
        let proxy = ScriptMessageProxy()
        config.userContentController.add(proxy, name: "gooddose")
        self.scriptProxy = proxy

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.underPageBackgroundColor = .black
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        let scroll = webView.scrollView
        scroll.backgroundColor = .black
        scroll.bounces = false
        scroll.alwaysBounceVertical = false
        scroll.alwaysBounceHorizontal = false
        scroll.contentInsetAdjustmentBehavior = .never // il sito usa env(safe-area-inset-*)
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 1
        self.webView = webView

        super.init()
        proxy.target = self
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    func loadHomeIfNeeded() {
        guard !started else { return }
        loadHome()
    }

    func loadHome() {
        started = true
        failed = false
        webView.load(URLRequest(url: Self.home))
    }

    // MARK: - Regole di navigazione

    private static func isAppURL(_ url: URL) -> Bool {
        url.scheme?.lowercased() == home.scheme && url.host?.lowercased() == home.host
    }

    private static let inlineSchemes: Set<String> = ["http", "https", "about", "blob", "data", "javascript"]

    private func openOutside(_ url: URL) {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""

        // Iframe (YouTube, Instagram, TikTok): si caricano normalmente.
        if let frame = navigationAction.targetFrame, !frame.isMainFrame {
            if Self.inlineSchemes.contains(scheme) {
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
                if navigationAction.navigationType == .linkActivated { openOutside(url) }
            }
            return
        }

        // Frame principale (targetFrame non nil) o nuova finestra (target=_blank, targetFrame nil).
        let newWindow = navigationAction.targetFrame == nil
        if Self.isAppURL(url) {
            if newWindow {
                decisionHandler(.cancel)
                webView.load(URLRequest(url: url))
            } else {
                decisionHandler(.allow)
            }
            return
        }
        if scheme == "about" && !newWindow {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if scheme != "javascript" && scheme != "about" { openOutside(url) }
    }

    /// target=_blank / window.open: mai una seconda webview.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if Self.isAppURL(url) {
                webView.load(URLRequest(url: url))
            } else if let scheme = url.scheme?.lowercased(), scheme != "about", scheme != "javascript" {
                openOutside(url)
            }
        }
        return nil
    }

    // MARK: - Vibrazione

    fileprivate func receive(_ message: WKScriptMessage) {
        // Solo dal frame principale del sito: gli iframe (YouTube…) non possono far vibrare.
        guard message.frameInfo.isMainFrame else { return }
        let origin = message.frameInfo.securityOrigin
        guard origin.protocol == "https",
              origin.host == "darioscafidi.github.io",
              origin.port == 0 || origin.port == 443 else { return }
        guard let body = message.body as? [String: Any],
              let haptic = body["haptic"] as? String else { return }

        let now = ProcessInfo.processInfo.systemUptime
        guard now - lastHaptic >= 0.04 else { return } // al massimo un impulso ogni 40 ms

        switch haptic {
        case "light":
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case "soft":
            UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        case "selection":
            UISelectionFeedbackGenerator().selectionChanged()
        case "success":
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        default:
            return
        }
        lastHaptic = now
    }

    // MARK: - Caricamento ed errori

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        failed = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handle(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handle(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadHome()
    }

    private func handle(_ error: Error) {
        let nsError = error as NSError
        // -999: navigazione annullata; WebKit 102: caricamento interrotto da una nostra .cancel.
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
        if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return }
        failed = true
    }
}

/// Riceve i messaggi JS e li gira al controller tramite un riferimento weak (niente cicli).
@MainActor
private final class ScriptMessageProxy: NSObject, WKScriptMessageHandler {
    weak var target: WebController?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.receive(message)
    }
}

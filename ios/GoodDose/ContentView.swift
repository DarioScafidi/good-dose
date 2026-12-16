import SwiftUI
import WebKit

struct ContentView: View {
    @StateObject private var web = WebController()
    @Environment(\.scenePhase) private var scenePhase
    @State private var backgroundedAt: Date?

    /// Dopo più di 30 minuti in background il sito viene ricaricato.
    private let reloadAfter: TimeInterval = 30 * 60

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            WebViewContainer(webView: web.webView)
                .ignoresSafeArea()

            if web.failed {
                OfflineView { web.loadHome() }
            }
        }
        .persistentSystemOverlays(.hidden)
        .onAppear { web.loadHomeIfNeeded() }
        .onChange(of: scenePhase) { phase in
            switch phase {
            case .background:
                backgroundedAt = Date()
            case .active:
                GoodDoseApp.activateAudioSession()
                if let since = backgroundedAt, Date().timeIntervalSince(since) > reloadAfter {
                    web.loadHome()
                }
                backgroundedAt = nil
            default:
                break
            }
        }
    }
}

private struct WebViewContainer: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context: Context) -> WKWebView { webView }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

private struct OfflineView: View {
    let retry: () -> Void

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 20) {
                Text("Nessuna connessione")
                    .font(.title3.weight(.semibold))
                    .foregroundColor(.white)
                Button(action: retry) {
                    Text("Riprova")
                        .font(.body.weight(.semibold))
                        .foregroundColor(.black)
                        .padding(.horizontal, 28)
                        .padding(.vertical, 12)
                        .background(Capsule().fill(Color.white))
                }
            }
        }
    }
}

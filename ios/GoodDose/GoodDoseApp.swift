import AVFoundation
import SwiftUI

@main
struct GoodDoseApp: App {
    init() {
        Self.activateAudioSession()
    }

    /// Categoria .playback: l'audio dei video si sente anche con l'interruttore silenzioso.
    static func activateAudioSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .moviePlayback, options: [])
        try? session.setActive(true)
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
                .statusBarHidden(true)
        }
    }
}

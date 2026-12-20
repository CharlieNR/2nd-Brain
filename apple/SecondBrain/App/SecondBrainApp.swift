import SwiftUI

@main
struct SecondBrainApp: App {
    @State private var auth = AuthService()
    @State private var store = BrainStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(auth)
                .environment(store)
        }
        #if os(macOS)
        .defaultSize(width: 1100, height: 720)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Memory") { NotificationCenter.default.post(name: .newMemory, object: nil) }
                    .keyboardShortcut("n")
            }
            CommandGroup(after: .toolbar) {
                Button("Refresh") { Task { await store.refresh() } }
                    .keyboardShortcut("r")
            }
        }
        #endif

        #if os(macOS)
        Settings {
            SettingsView()
                .environment(auth)
                .environment(store)
                .frame(width: 560, height: 560)
        }
        #endif
    }
}

extension Notification.Name {
    static let newMemory = Notification.Name("SecondBrain.newMemory")
}

struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BrainStore.self) private var store

    var body: some View {
        Group {
            if !Backend.isConfigured {
                SetupNeededView()
            } else {
                switch auth.state {
                case .loading:
                    ProgressView("Opening your brain…")
                case .signedIn:
                    MainView()
                default:
                    SignInView()
                }
            }
        }
        .task { await auth.bootstrap() }
        .onChange(of: auth.state) { _, new in
            if case .signedOut = new { store.reset() }
        }
    }
}

struct SetupNeededView: View {
    var body: some View {
        ContentUnavailableView {
            Label("Backend not configured", systemImage: "externaldrive.badge.exclamationmark")
        } description: {
            Text(Backend.configureError ?? "AppwriteConfig.json is missing.")
            Text("Run `npm run build && npm run setup` in the server folder, then rebuild the app.")
                .font(.callout)
        }
        .padding()
    }
}

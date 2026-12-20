import AppIntents
import Foundation

/// "Save to 2nd Brain" – usable from Siri, Shortcuts, Spotlight and the Action button.
struct SaveMemoryIntent: AppIntent {
    static var title: LocalizedStringResource = "Save to 2nd Brain"
    static var description = IntentDescription("Save a note to your 2nd Brain.")

    @Parameter(title: "Title") var memoryTitle: String
    @Parameter(title: "Content", inputOptions: String.IntentInputOptions(multiline: true)) var content: String
    @Parameter(title: "Project") var project: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Save \(\.$memoryTitle) to 2nd Brain") {
            \.$content
            \.$project
        }
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard Backend.isConfigured else { throw BrainError.message("2nd Brain isn't configured yet.") }
        if Backend.userId == nil {
            guard let user = try? await Backend.account.get() else { throw BrainError.message("Open 2nd Brain and sign in first.") }
            Backend.userId = user.id
        }
        var draft = MemoryDraft()
        draft.title = memoryTitle
        draft.content = content
        draft.project = project ?? ""
        _ = try await API.createMemory(draft)
        return .result(dialog: "Saved “\(memoryTitle)” to your 2nd Brain.")
    }
}

struct SecondBrainShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: SaveMemoryIntent(),
            phrases: ["Save to \(.applicationName)", "Remember this in \(.applicationName)"],
            shortTitle: "Save Memory",
            systemImageName: "brain"
        )
    }
}

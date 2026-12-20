import SwiftUI

struct SettingsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BrainStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var newLabel = "Claude Code"
    @State private var created: CreatedToken?
    @State private var creating = false

    var body: some View {
        Form {
            Section("Account") {
                if case .signedIn(let email) = auth.state {
                    LabeledContent("Signed in as", value: email)
                }
                LabeledContent("Memories", value: "\(store.memories.count)")
                Button("Sign out", role: .destructive) {
                    Task {
                        await auth.signOut()
                        dismiss()
                    }
                }
            }

            Section {
                Picker("Connect", selection: $newLabel) {
                    ForEach(["Claude Code", "Claude.ai", "Claude Desktop", "Claude (other)"], id: \.self) { Text($0) }
                }
                Button {
                    creating = true
                    Task {
                        if let token = await store.createToken(label: newLabel) {
                            created = CreatedToken(label: newLabel, token: token)
                        }
                        creating = false
                    }
                } label: {
                    Label("Create connection", systemImage: "key.horizontal")
                }
                .disabled(creating || Backend.connectorBase == nil)
            } header: {
                Text("Claude connections")
            } footer: {
                Text("Each connection is a personal token that lets that Claude read and save memories as you. Revoke one at any time.")
            }

            if !store.tokens.isEmpty {
                Section("Active connections") {
                    ForEach(store.tokens) { t in
                        HStack {
                            VStack(alignment: .leading) {
                                Text(t.label)
                                Text("\(t.prefix ?? "sb_")…  ·  " + (t.lastUsedDate.map { "used \($0.formatted(.relative(presentation: .named)))" } ?? "never used"))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Revoke", role: .destructive) { Task { await store.revoke(t) } }
                                .buttonStyle(.borderless)
                        }
                    }
                }
            }

            Section("Connector endpoint") {
                Text(Backend.connectorBase.map { $0 + "/mcp" } ?? "Not deployed")
                    .font(.caption.monospaced()).textSelection(.enabled)
            }
        }
        .formStyle(.grouped)
        .navigationTitle("Settings")
        .toolbar {
            #if os(iOS)
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            #endif
        }
        .task { await store.refreshTokens() }
        .sheet(item: $created) { ConnectionInstructionsView(created: $0) }
    }
}

struct CreatedToken: Identifiable {
    let label: String
    let token: String
    var id: String { token }
}

struct ConnectionInstructionsView: View {
    let created: CreatedToken
    @Environment(\.dismiss) private var dismiss

    private var base: String { Backend.connectorBase ?? "https://YOUR-CONNECTOR" }
    private var connectorURL: String { "\(base)/mcp/\(created.token)" }
    private var claudeCodeCommand: String {
        "claude mcp add --transport http --scope user second-brain \(base)/mcp --header \"Authorization: Bearer \(created.token)\""
    }
    private var pluginEnv: String {
        "export SECOND_BRAIN_URL=\"\(base)\"\nexport SECOND_BRAIN_TOKEN=\"\(created.token)\""
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Label("Copy these now. The token is shown only once.", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange).font(.callout.bold())

                    if created.label == "Claude Code" {
                        block("1. Install the plugin (recommended)",
                              "Add these to ~/.zshrc, then in Claude Code run `/plugin marketplace add <path to 2nd_Brain>/claude-plugin` and `/plugin install second-brain@second-brain`.",
                              pluginEnv)
                        block("…or just add the MCP server", "Run once in Terminal:", claudeCodeCommand)
                    } else {
                        block("Custom connector URL",
                              "In \(created.label): Settings → Connectors → Add custom connector. Name it “2nd Brain” and paste this URL (leave OAuth fields empty).",
                              connectorURL)
                    }
                    block("Token", "For scripts and hooks (send as `Authorization: Bearer <token>`):", created.token)
                }
                .padding()
            }
            .navigationTitle("Connect \(created.label)")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        #if os(macOS)
        .frame(minWidth: 560, minHeight: 480)
        #endif
    }

    private func block(_ title: String, _ help: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.headline)
            Text(.init(help)).font(.callout).foregroundStyle(.secondary)
            HStack(alignment: .top) {
                Text(value).font(.caption.monospaced()).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button { Clipboard.copy(value) } label: { Image(systemName: "doc.on.doc") }
                    .buttonStyle(.borderless)
            }
            .padding(10)
            .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
        }
    }
}

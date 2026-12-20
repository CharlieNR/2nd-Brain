import SwiftUI

struct MainView: View {
    @Environment(BrainStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @State private var sidebar: SidebarItem? = .all
    @State private var selection: String?
    @State private var search = ""
    @State private var editor: EditorTarget?
    @State private var showSettings = false

    var body: some View {
        NavigationSplitView {
            SidebarView(selection: $sidebar)
                .navigationTitle("2nd Brain")
                .toolbar {
                    #if os(iOS)
                    ToolbarItem(placement: .topBarLeading) {
                        Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                    }
                    #endif
                }
        } content: {
            MemoryListView(item: sidebar ?? .all, search: search, selection: $selection, editor: $editor)
                .searchable(text: $search, prompt: "Search memories")
        } detail: {
            if let m = store.memory(id: selection) {
                MemoryDetailView(memory: m, editor: $editor, selection: $selection)
            } else {
                ContentUnavailableView("No memory selected", systemImage: "brain", description: Text("Pick a memory, or press + to add one."))
            }
        }
        .sheet(item: $editor) { target in
            MemoryEditorView(target: target) { saved in selection = saved.id }
        }
        .sheet(isPresented: $showSettings) {
            NavigationStack { SettingsView() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .newMemory)) { _ in editor = .new }
        .task {
            // Pull periodically so memories Claude saves show up without manual refresh.
            while !Task.isCancelled {
                if scenePhase == .active { await store.refresh() }
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await store.refresh() } }
        }
        .alert("Something went wrong", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.error ?? "")
        }
    }
}

enum EditorTarget: Identifiable {
    case new
    case edit(Memory)
    var id: String {
        switch self {
        case .new: "new"
        case .edit(let m): m.id
        }
    }
}

struct SidebarView: View {
    @Environment(BrainStore.self) private var store
    @Binding var selection: SidebarItem?

    var body: some View {
        List(selection: $selection) {
            Section {
                row(.all, count: store.memories.count)
                row(.pinned, count: store.memories.filter(\.pinned).count)
                row(.claude, count: store.memories.filter(\.isFromClaude).count)
                row(.recent, count: nil)
            }
            if !store.projects.isEmpty {
                Section("Projects") {
                    ForEach(store.projects, id: \.name) { p in row(.project(p.name), count: p.count) }
                }
            }
            if !store.kinds.isEmpty {
                Section("Kinds") {
                    ForEach(store.kinds) { k in row(.kind(k), count: store.memories.filter { $0.memoryKind == k }.count) }
                }
            }
            if !store.tags.isEmpty {
                Section("Tags") {
                    ForEach(store.tags.prefix(40), id: \.name) { t in row(.tag(t.name), count: t.count) }
                }
            }
        }
        .listStyle(.sidebar)
        .refreshable { await store.refresh() }
    }

    private func row(_ item: SidebarItem, count: Int?) -> some View {
        NavigationLink(value: item) {
            HStack {
                Label(item.title, systemImage: item.symbol)
                Spacer()
                if let count, count > 0 { Text("\(count)").foregroundStyle(.secondary).monospacedDigit() }
            }
        }
    }
}

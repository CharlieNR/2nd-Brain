import SwiftUI

struct MemoryListView: View {
    @Environment(BrainStore.self) private var store
    let item: SidebarItem
    let search: String
    @Binding var selection: String?
    @Binding var editor: EditorTarget?

    var body: some View {
        let items = store.memories(for: item, search: search)
        List(selection: $selection) {
            ForEach(items) { m in
                MemoryRow(memory: m)
                    .tag(m.id)
                    .contextMenu {
                        Button(m.pinned ? "Unpin" : "Pin", systemImage: m.pinned ? "pin.slash" : "pin") { Task { await store.togglePin(m) } }
                        Button("Edit", systemImage: "pencil") { editor = .edit(m) }
                        Button("Copy Content", systemImage: "doc.on.doc") { Clipboard.copy(m.content) }
                        Divider()
                        Button("Delete", systemImage: "trash", role: .destructive) { Task { await store.delete(m) } }
                    }
                    .swipeActions(edge: .trailing) {
                        Button("Delete", systemImage: "trash", role: .destructive) { Task { await store.delete(m) } }
                    }
                    .swipeActions(edge: .leading) {
                        Button(m.pinned ? "Unpin" : "Pin", systemImage: "pin") { Task { await store.togglePin(m) } }.tint(.orange)
                    }
            }
        }
        .overlay {
            if items.isEmpty {
                if store.isLoading && store.memories.isEmpty {
                    ProgressView()
                } else if !search.isEmpty {
                    ContentUnavailableView.search(text: search)
                } else {
                    ContentUnavailableView("Nothing here yet", systemImage: "brain",
                                           description: Text("Add a memory, or connect Claude in Settings so it can save what it learns."))
                }
            }
        }
        .navigationTitle(item.title)
        .refreshable { await store.refresh() }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { editor = .new } label: { Label("New Memory", systemImage: "plus") }
            }
            #if os(macOS)
            ToolbarItem {
                Button { Task { await store.refresh() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
            }
            #endif
        }
    }
}

struct MemoryRow: View {
    let memory: Memory

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Image(systemName: memory.memoryKind.symbol).foregroundStyle(.tint).frame(width: 18)
                Text(memory.title).font(.headline).lineLimit(1)
                Spacer(minLength: 0)
                if memory.pinned { Image(systemName: "pin.fill").font(.caption).foregroundStyle(.orange) }
                if !memory.attachments.isEmpty { Image(systemName: "paperclip").font(.caption).foregroundStyle(.secondary) }
                if memory.isFromClaude { Image(systemName: "sparkles").font(.caption).foregroundStyle(.purple) }
            }
            Text(memory.content.replacingOccurrences(of: "\n", with: " "))
                .font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            HStack(spacing: 6) {
                if let p = memory.project { Text(p).font(.caption2.bold()).foregroundStyle(.tint) }
                if let d = memory.updatedDate { Text(d, format: .relative(presentation: .named)).font(.caption2).foregroundStyle(.tertiary) }
            }
        }
        .padding(.vertical, 2)
    }
}

struct MemoryDetailView: View {
    @Environment(BrainStore.self) private var store
    let memory: Memory
    @Binding var editor: EditorTarget?
    @Binding var selection: String?
    @State private var confirmDelete = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(memory.title).font(.largeTitle.bold()).textSelection(.enabled)
                metadata
                Divider()
                MarkdownView(text: memory.content)
                AttachmentsSection(ids: memory.attachments)
                if let url = memory.sourceUrl.flatMap(URL.init(string:)) {
                    Link(destination: url) { Label(url.absoluteString, systemImage: "link") }.font(.callout)
                }
            }
            .padding()
            .frame(maxWidth: 800, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .toolbar {
            ToolbarItemGroup {
                Button { Task { await store.togglePin(memory) } } label: {
                    Label(memory.pinned ? "Unpin" : "Pin", systemImage: memory.pinned ? "pin.slash" : "pin")
                }
                Button { editor = .edit(memory) } label: { Label("Edit", systemImage: "pencil") }
                ShareLink(item: "# \(memory.title)\n\n\(memory.content)")
                Button(role: .destructive) { confirmDelete = true } label: { Label("Delete", systemImage: "trash") }
            }
        }
        .confirmationDialog("Delete “\(memory.title)”?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive) {
                Task {
                    await store.delete(memory)
                    selection = nil
                }
            }
        } message: {
            Text("This removes it for you and for every Claude.")
        }
    }

    private var metadata: some View {
        FlowLayout(spacing: 6) {
            Chip(text: memory.memoryKind.label, symbol: memory.memoryKind.symbol)
            if let p = memory.project { Chip(text: p, symbol: "folder") }
            if let s = memory.source { Chip(text: s, symbol: memory.isFromClaude ? "sparkles" : "person") }
            ForEach(memory.tags, id: \.self) { Chip(text: "#\($0)", symbol: nil) }
            if let d = memory.updatedDate {
                Text("Updated \(d.formatted(date: .abbreviated, time: .shortened))").font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

struct Chip: View {
    let text: String
    let symbol: String?
    var body: some View {
        HStack(spacing: 4) {
            if let symbol { Image(systemName: symbol) }
            Text(text)
        }
        .font(.caption)
        .padding(.horizontal, 8).padding(.vertical, 4)
        .background(.quaternary, in: Capsule())
    }
}

/// Simple wrapping layout for chips.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxW = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, widest: CGFloat = 0
        for s in subviews {
            let sz = s.sizeThatFits(.unspecified)
            if x > 0, x + sz.width > maxW { x = 0; y += rowH + spacing; rowH = 0 }
            x += sz.width + spacing
            rowH = max(rowH, sz.height)
            widest = max(widest, x)
        }
        return CGSize(width: min(widest, maxW), height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowH: CGFloat = 0
        for s in subviews {
            let sz = s.sizeThatFits(.unspecified)
            if x > bounds.minX, x + sz.width > bounds.maxX { x = bounds.minX; y += rowH + spacing; rowH = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sz))
            x += sz.width + spacing
            rowH = max(rowH, sz.height)
        }
    }
}

/// Lightweight block-level markdown: headings, bullets, numbered lists, quotes, code fences, inline styles.
struct MarkdownView: View {
    let text: String

    private enum Block: Hashable {
        case heading(Int, String), bullet(String), numbered(String, String), quote(String), code(String), paragraph(String), rule
    }

    private var blocks: [Block] {
        var out: [Block] = []
        var para: [String] = []
        var code: [String]?
        func flush() { if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))); para = [] } }
        for line in text.components(separatedBy: "\n") {
            let t = line.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("```") {
                if let c = code { out.append(.code(c.joined(separator: "\n"))); code = nil } else { flush(); code = [] }
                continue
            }
            if code != nil { code!.append(line); continue }
            if t.isEmpty { flush(); continue }
            if t == "---" || t == "***" { flush(); out.append(.rule); continue }
            if let m = t.firstMatch(of: /^(#{1,6})\s+(.*)$/) { flush(); out.append(.heading(m.1.count, String(m.2))); continue }
            if let m = t.firstMatch(of: /^[-*+]\s+(.*)$/) { flush(); out.append(.bullet(String(m.1))); continue }
            if let m = t.firstMatch(of: /^(\d+)[.)]\s+(.*)$/) { flush(); out.append(.numbered(String(m.1), String(m.2))); continue }
            if let m = t.firstMatch(of: /^>\s?(.*)$/) { flush(); out.append(.quote(String(m.1))); continue }
            para.append(line)
        }
        if let c = code { out.append(.code(c.joined(separator: "\n"))) }
        flush()
        return out
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                switch b {
                case .heading(let level, let s):
                    inline(s).font(level == 1 ? .title.bold() : level == 2 ? .title2.bold() : .title3.bold()).padding(.top, 4)
                case .bullet(let s):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•"); inline(s) }
                case .numbered(let n, let s):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(n).").monospacedDigit(); inline(s) }
                case .quote(let s):
                    inline(s).italic().foregroundStyle(.secondary).padding(.leading, 10)
                        .overlay(alignment: .leading) { Rectangle().fill(.tint).frame(width: 3) }
                case .code(let s):
                    ScrollView(.horizontal) {
                        Text(s).font(.system(.callout, design: .monospaced)).textSelection(.enabled).padding(10)
                    }
                    .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                case .paragraph(let s):
                    inline(s)
                case .rule:
                    Divider()
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func inline(_ s: String) -> Text {
        let opts = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        if let a = try? AttributedString(markdown: s, options: opts) { return Text(a) }
        return Text(s)
    }
}

struct MemoryEditorView: View {
    @Environment(BrainStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let target: EditorTarget
    var onSaved: (Memory) -> Void
    @State private var draft = MemoryDraft()
    @State private var saving = false
    @State private var uploadedThisSession: [String] = []

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $draft.title)
                    Picker("Kind", selection: $draft.kind) {
                        ForEach(MemoryKind.allCases) { Label($0.label, systemImage: $0.symbol).tag($0) }
                    }
                    TextField("Project (optional)", text: $draft.project)
                    TextField("Tags, comma separated", text: $draft.tagsText)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    TextField("Source URL (optional)", text: $draft.sourceUrl)
                    Toggle("Pinned", isOn: $draft.pinned)
                }
                Section("Content (Markdown)") {
                    TextEditor(text: $draft.content)
                        .font(.body.monospaced())
                        .frame(minHeight: 240)
                }
                AttachmentEditor(ids: $draft.attachments, uploadedThisSession: $uploadedThisSession)
            }
            .formStyle(.grouped)
            .navigationTitle(isNew ? "New Memory" : "Edit Memory")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        // Don't leave orphaned uploads behind.
                        let orphans = uploadedThisSession
                        Task { for id in orphans { await Files.delete(id) } }
                        dismiss()
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        saving = true
                        Task {
                            if let saved = await store.save(draft, editing: editingID) {
                                if case .edit(let original) = target {
                                    for id in original.attachments where !saved.attachments.contains(id) { await Files.delete(id) }
                                }
                                onSaved(saved)
                                dismiss()
                            }
                            saving = false
                        }
                    }
                    .disabled(!draft.isValid || saving)
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 560, minHeight: 560)
        #endif
        .onAppear {
            if case .edit(let m) = target { draft = MemoryDraft(m) }
        }
    }

    private var isNew: Bool { if case .new = target { true } else { false } }
    private var editingID: String? { if case .edit(let m) = target { m.id } else { nil } }
}

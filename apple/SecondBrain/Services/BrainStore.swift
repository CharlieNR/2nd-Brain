import Foundation
import Observation

enum SidebarItem: Hashable {
    case all, pinned, claude, recent
    case kind(MemoryKind)
    case project(String)
    case tag(String)

    var title: String {
        switch self {
        case .all: "All Memories"
        case .pinned: "Pinned"
        case .claude: "Saved by Claude"
        case .recent: "Last 7 Days"
        case .kind(let k): k.label
        case .project(let p): p
        case .tag(let t): "#\(t)"
        }
    }

    var symbol: String {
        switch self {
        case .all: "brain"
        case .pinned: "pin"
        case .claude: "sparkles"
        case .recent: "clock"
        case .kind(let k): k.symbol
        case .project: "folder"
        case .tag: "number"
        }
    }
}

@MainActor
@Observable
final class BrainStore {
    var memories: [Memory] = []
    var tokens: [ApiToken] = []
    var isLoading = false
    var error: String?
    var lastRefresh: Date?

    // MARK: Derived

    var projects: [(name: String, count: Int)] { tally(memories.compactMap { $0.project?.nilIfEmpty }) }
    var tags: [(name: String, count: Int)] { tally(memories.flatMap(\.tags)) }
    var kinds: [MemoryKind] { MemoryKind.allCases.filter { k in memories.contains { $0.memoryKind == k } } }

    private func tally(_ xs: [String]) -> [(name: String, count: Int)] {
        Dictionary(xs.map { ($0, 1) }, uniquingKeysWith: +)
            .map { (name: $0.key, count: $0.value) }
            .sorted { $0.count != $1.count ? $0.count > $1.count : $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    func memories(for item: SidebarItem, search: String) -> [Memory] {
        let weekAgo = Date().addingTimeInterval(-7 * 86400)
        let base = memories.filter { m in
            switch item {
            case .all: true
            case .pinned: m.pinned
            case .claude: m.isFromClaude
            case .recent: (m.updatedDate ?? .distantPast) > weekAgo
            case .kind(let k): m.memoryKind == k
            case .project(let p): m.project == p
            case .tag(let t): m.tags.contains(t)
            }
        }
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        let terms = q.split(separator: " ").map(String.init)
        let filtered = terms.isEmpty ? base : base.filter { m in
            let hay = "\(m.title) \(m.content) \(m.tags.joined(separator: " ")) \(m.project ?? "") \(m.kind ?? "")".lowercased()
            return terms.allSatisfy { hay.contains($0) }
        }
        return filtered.sorted {
            if $0.pinned != $1.pinned { return $0.pinned }
            return $0.updatedAt > $1.updatedAt
        }
    }

    func memory(id: String?) -> Memory? { id.flatMap { id in memories.first { $0.id == id } } }

    // MARK: Actions

    func refresh() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            memories = try await API.listMemories()
            lastRefresh = Date()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    @discardableResult
    func save(_ draft: MemoryDraft, editing id: String?) async -> Memory? {
        do {
            let saved = if let id { try await API.updateMemory(id: id, draft) } else { try await API.createMemory(draft) }
            upsert(saved)
            return saved
        } catch {
            self.error = error.localizedDescription
            return nil
        }
    }

    func togglePin(_ m: Memory) async {
        do { upsert(try await API.setPinned(id: m.id, !m.pinned)) } catch { self.error = error.localizedDescription }
    }

    func delete(_ m: Memory) async {
        do {
            try await API.deleteMemory(id: m.id)
            for f in m.attachments { await Files.delete(f) }
            memories.removeAll { $0.id == m.id }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func upsert(_ m: Memory) {
        if let i = memories.firstIndex(where: { $0.id == m.id }) { memories[i] = m } else { memories.append(m) }
    }

    // MARK: Tokens

    func refreshTokens() async {
        do { tokens = try await API.listTokens().sorted { ($0.createdAt ?? "") > ($1.createdAt ?? "") } } catch {
            self.error = error.localizedDescription
        }
    }

    func createToken(label: String) async -> String? {
        do {
            let (record, plaintext) = try await API.createToken(label: label)
            tokens.insert(record, at: 0)
            return plaintext
        } catch {
            self.error = error.localizedDescription
            return nil
        }
    }

    func revoke(_ t: ApiToken) async {
        do {
            try await API.deleteToken(id: t.id)
            tokens.removeAll { $0.id == t.id }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func reset() {
        memories = []
        tokens = []
        error = nil
    }
}

extension String {
    var nilIfEmpty: String? { trimmingCharacters(in: .whitespaces).isEmpty ? nil : self }
}

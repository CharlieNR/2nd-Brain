import Foundation

struct Memory: Codable, Identifiable, Hashable {
    var id: String
    var title: String
    var content: String
    var kind: String?
    var tags: [String]
    var project: String?
    var source: String?
    var sourceUrl: String?
    var pinned: Bool
    var attachments: [String] = []
    var createdAt: String
    var updatedAt: String

    enum CodingKeys: String, CodingKey {
        case id, title, content, kind, tags, project, source, sourceUrl, pinned, attachments, createdAt, updatedAt
    }

    init(id: String, title: String, content: String, kind: String?, tags: [String], project: String?,
         source: String?, sourceUrl: String?, pinned: Bool, attachments: [String] = [], createdAt: String, updatedAt: String) {
        self.id = id; self.title = title; self.content = content; self.kind = kind; self.tags = tags
        self.project = project; self.source = source; self.sourceUrl = sourceUrl; self.pinned = pinned
        self.attachments = attachments
        self.createdAt = createdAt; self.updatedAt = updatedAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        content = try c.decodeIfPresent(String.self, forKey: .content) ?? ""
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        tags = (try c.decodeIfPresent([String?].self, forKey: .tags) ?? []).compactMap { $0 }
        project = try c.decodeIfPresent(String.self, forKey: .project)
        source = try c.decodeIfPresent(String.self, forKey: .source)
        sourceUrl = try c.decodeIfPresent(String.self, forKey: .sourceUrl)
        pinned = try c.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
        attachments = (try c.decodeIfPresent([String?].self, forKey: .attachments) ?? []).compactMap { $0 }
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt) ?? ""
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? ""
    }

    var updatedDate: Date? { ISO8601.parse(updatedAt) }
    var createdDate: Date? { ISO8601.parse(createdAt) }
    var memoryKind: MemoryKind { MemoryKind(rawValue: kind ?? "note") ?? .note }
    var isFromClaude: Bool { (source ?? "").localizedCaseInsensitiveContains("claude") }
}

struct ApiToken: Codable, Identifiable, Hashable {
    var id: String
    var label: String
    var prefix: String?
    var lastUsedAt: String?
    var createdAt: String?

    var lastUsedDate: Date? { lastUsedAt.flatMap(ISO8601.parse) }
}

enum MemoryKind: String, CaseIterable, Identifiable {
    case note, fact, decision, insight, snippet, link, todo, person, reference
    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var symbol: String {
        switch self {
        case .note: "note.text"
        case .fact: "checkmark.seal"
        case .decision: "arrow.triangle.branch"
        case .insight: "lightbulb"
        case .snippet: "chevron.left.forwardslash.chevron.right"
        case .link: "link"
        case .todo: "checklist"
        case .person: "person"
        case .reference: "book"
        }
    }
}

/// Fields the user edits; used for both create and update.
struct MemoryDraft: Equatable {
    var title = ""
    var content = ""
    var kind: MemoryKind = .note
    var tagsText = ""
    var project = ""
    var sourceUrl = ""
    var pinned = false
    var attachments: [String] = []

    init() {}
    init(_ m: Memory) {
        title = m.title
        content = m.content
        kind = m.memoryKind
        tagsText = m.tags.joined(separator: ", ")
        project = m.project ?? ""
        sourceUrl = m.sourceUrl ?? ""
        pinned = m.pinned
        attachments = m.attachments
    }

    var tags: [String] {
        var seen = Set<String>()
        return tagsText
            .split(whereSeparator: { $0 == "," || $0 == " " })
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: "#", with: "") }
            .filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    var isValid: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

enum ISO8601 {
    private static let withFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let plain = ISO8601DateFormatter()
    static func parse(_ s: String) -> Date? { withFraction.date(from: s) ?? plain.date(from: s) }
}

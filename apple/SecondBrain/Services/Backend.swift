import Appwrite
import CryptoKit
import Foundation
import Security

/// Values written by `server/scripts/setup.mjs` into apple/AppwriteConfig.json (bundled into the app).
struct AppConfig: Decodable {
    let endpoint: String
    let projectId: String
    let databaseId: String
    let connectorUrl: String

    static let shared: AppConfig? = {
        guard let url = Bundle.main.url(forResource: "AppwriteConfig", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(AppConfig.self, from: data)
    }()
}

/// Shared Appwrite client for the app process.
enum Backend {
    static var config: AppConfig? { AppConfig.shared }
    static var isConfigured: Bool { config != nil }
    static var configureError: String? { isConfigured ? nil : "AppwriteConfig.json is missing from the app bundle." }

    static let client: Client = {
        let c = Client()
        if let cfg = AppConfig.shared { _ = c.setEndpoint(cfg.endpoint).setProject(cfg.projectId) }
        return c
    }()
    static let account = Account(client)
    static let tables = TablesDB(client)
    static let storage = Storage(client)
    static let bucketId = "attachments"

    /// Base URL of the MCP connector function, without trailing slash.
    static var connectorBase: String? {
        guard let s = config?.connectorUrl, !s.isEmpty else { return nil }
        return s.hasSuffix("/") ? String(s.dropLast()) : s
    }

    /// Set after sign-in; rows are stamped with it so the connector can find them.
    static var userId: String?
}

enum BrainError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self { case .message(let m): m }
    }

    static func describe(_ error: Error) -> String {
        if let e = error as? AppwriteError { return e.message }
        return error.localizedDescription
    }
}

/// Row payloads (columns only; $id/$createdAt/$updatedAt come from Row).
private struct MemoryColumns: Codable {
    var title: String?
    var content: String?
    var kind: String?
    var tags: [String]?
    var project: String?
    var source: String?
    var sourceUrl: String?
    var pinned: Bool?
    var attachments: [String]?
}

private struct TokenColumns: Codable {
    var label: String?
    var prefix: String?
    var lastUsedAt: String?
}

/// Data access for memories and Claude connection tokens.
enum API {
    private static var db: String { Backend.config?.databaseId ?? "brain" }

    private static func requireUser() throws -> String {
        guard let id = Backend.userId else { throw BrainError.message("Not signed in.") }
        return id
    }

    private static func ownerPermissions(_ uid: String) -> [String] {
        [Permission.read(Role.user(uid)), Permission.update(Role.user(uid)), Permission.delete(Role.user(uid))]
    }

    private static func memory(_ row: AppwriteModels.Row<MemoryColumns>) -> Memory {
        Memory(id: row.id, title: row.data.title ?? "", content: row.data.content ?? "", kind: row.data.kind,
               tags: row.data.tags ?? [], project: row.data.project, source: row.data.source,
               sourceUrl: row.data.sourceUrl, pinned: row.data.pinned ?? false, attachments: row.data.attachments ?? [],
               createdAt: row.createdAt, updatedAt: row.updatedAt)
    }

    private static func wrap<T>(_ work: () async throws -> T) async throws -> T {
        do { return try await work() } catch { throw BrainError.message(BrainError.describe(error)) }
    }

    // MARK: Memories

    static func listMemories() async throws -> [Memory] {
        try await wrap {
            var out: [Memory] = []
            var cursor: String?
            repeat {
                var q = [Query.orderDesc("$updatedAt"), Query.limit(500)]
                if let cursor { q.append(Query.cursorAfter(cursor)) }
                let page = try await Backend.tables.listRows(databaseId: db, tableId: "memories", queries: q, nestedType: MemoryColumns.self)
                out.append(contentsOf: page.rows.map(memory))
                cursor = page.rows.count == 500 ? page.rows.last?.id : nil
            } while cursor != nil
            return out
        }
    }

    static func fields(from d: MemoryDraft, source: String?) -> [String: Any] {
        var f: [String: Any] = [
            "title": d.title.trimmingCharacters(in: .whitespacesAndNewlines),
            "content": d.content,
            "kind": d.kind.rawValue,
            "tags": d.tags,
            "pinned": d.pinned,
            "attachments": d.attachments,
        ]
        let project = d.project.trimmingCharacters(in: .whitespaces)
        f["project"] = project.isEmpty ? NSNull() : project
        let url = d.sourceUrl.trimmingCharacters(in: .whitespaces)
        f["sourceUrl"] = url.isEmpty ? NSNull() : url
        if let source { f["source"] = source }
        return f
    }

    static func createMemory(_ d: MemoryDraft) async throws -> Memory {
        try await wrap {
            let uid = try requireUser()
            var data = fields(from: d, source: Platform.sourceName)
            data["userId"] = uid
            let row = try await Backend.tables.createRow(databaseId: db, tableId: "memories", rowId: ID.unique(), data: data,
                                                         permissions: ownerPermissions(uid), nestedType: MemoryColumns.self)
            return memory(row)
        }
    }

    static func updateMemory(id: String, _ d: MemoryDraft) async throws -> Memory {
        try await wrap {
            let row = try await Backend.tables.updateRow(databaseId: db, tableId: "memories", rowId: id,
                                                         data: fields(from: d, source: nil), nestedType: MemoryColumns.self)
            return memory(row)
        }
    }

    static func setPinned(id: String, _ pinned: Bool) async throws -> Memory {
        try await wrap {
            let row = try await Backend.tables.updateRow(databaseId: db, tableId: "memories", rowId: id,
                                                         data: ["pinned": pinned], nestedType: MemoryColumns.self)
            return memory(row)
        }
    }

    static func deleteMemory(id: String) async throws {
        try await wrap { _ = try await Backend.tables.deleteRow(databaseId: db, tableId: "memories", rowId: id) }
    }

    // MARK: Tokens

    static func listTokens() async throws -> [ApiToken] {
        try await wrap {
            let page = try await Backend.tables.listRows(databaseId: db, tableId: "tokens",
                                                         queries: [Query.orderDesc("$createdAt"), Query.limit(100)],
                                                         nestedType: TokenColumns.self)
            return page.rows.map {
                ApiToken(id: $0.id, label: $0.data.label ?? "Claude", prefix: $0.data.prefix,
                         lastUsedAt: $0.data.lastUsedAt, createdAt: $0.createdAt)
            }
        }
    }

    /// Creates a token; returns the stored record and the plaintext (shown to the user once).
    static func createToken(label: String) async throws -> (ApiToken, String) {
        try await wrap {
            let uid = try requireUser()
            let plaintext = TokenGenerator.make()
            let row = try await Backend.tables.createRow(
                databaseId: db, tableId: "tokens", rowId: ID.unique(),
                data: ["label": label, "tokenHash": TokenGenerator.hash(plaintext), "prefix": String(plaintext.prefix(8)), "userId": uid],
                permissions: ownerPermissions(uid), nestedType: TokenColumns.self)
            return (ApiToken(id: row.id, label: label, prefix: row.data.prefix, lastUsedAt: nil, createdAt: row.createdAt), plaintext)
        }
    }

    static func deleteToken(id: String) async throws {
        try await wrap { _ = try await Backend.tables.deleteRow(databaseId: db, tableId: "tokens", rowId: id) }
    }
}

enum TokenGenerator {
    static func make() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        let b64 = Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return "sb_" + b64
    }

    /// Must match the server: sha256(token.trim()) as lowercase hex.
    static func hash(_ token: String) -> String {
        SHA256.hash(data: Data(token.trimmingCharacters(in: .whitespacesAndNewlines).utf8))
            .map { String(format: "%02x", $0) }.joined()
    }
}

#if canImport(UIKit)
import UIKit
#endif
#if canImport(AppKit)
import AppKit
#endif

enum Platform {
    static var sourceName: String {
        #if os(macOS)
        "Mac app"
        #else
        UIDevice.current.userInterfaceIdiom == .pad ? "iPad app" : "iPhone app"
        #endif
    }
}

enum Clipboard {
    static func copy(_ s: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(s, forType: .string)
        #else
        UIPasteboard.general.string = s
        #endif
    }
}

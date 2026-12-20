import Appwrite
import Foundation
import Observation

@MainActor
@Observable
final class AuthService {
    enum State: Equatable {
        case loading
        case signedOut
        case signedIn(email: String)
    }

    var state: State = .loading
    var busy = false
    var error: String?

    func bootstrap() async {
        guard Backend.isConfigured else { state = .signedOut; return }
        do {
            let user = try await Backend.account.get()
            Backend.userId = user.id
            state = .signedIn(email: user.email)
        } catch {
            state = .signedOut
        }
    }

    private func run(_ work: () async throws -> Void) async {
        busy = true
        error = nil
        defer { busy = false }
        do { try await work() } catch { self.error = BrainError.describe(error) }
    }

    func signIn(email: String, password: String) async {
        await run {
            _ = try await Backend.account.createEmailPasswordSession(email: email, password: password)
            let user = try await Backend.account.get()
            Backend.userId = user.id
            state = .signedIn(email: user.email)
        }
    }

    func signUp(email: String, password: String) async {
        await run {
            _ = try await Backend.account.create(userId: ID.unique(), email: email, password: password)
        }
        if error == nil { await signIn(email: email, password: password) }
    }

    func signOut() async {
        _ = try? await Backend.account.deleteSession(sessionId: "current")
        Backend.userId = nil
        state = .signedOut
    }
}

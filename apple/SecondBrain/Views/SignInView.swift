import SwiftUI

struct SignInView: View {
    @Environment(AuthService.self) private var auth
    @State private var email = ""
    @State private var password = ""
    @State private var creatingAccount = false

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                VStack(spacing: 8) {
                    Image(systemName: "brain.head.profile")
                        .font(.system(size: 56))
                        .foregroundStyle(.tint)
                    Text("2nd Brain").font(.largeTitle.bold())
                    Text("One memory for you and every Claude.")
                        .foregroundStyle(.secondary)
                }
                .padding(.top, 40)

                VStack(spacing: 12) { form }
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 360)

                if let error = auth.error {
                    Text(error).foregroundStyle(.red).font(.callout).multilineTextAlignment(.center)
                        .frame(maxWidth: 360)
                }
            }
            .frame(maxWidth: .infinity)
            .padding()
        }
        .disabled(auth.busy)
    }

    @ViewBuilder private var form: some View {
        TextField("Email", text: $email)
            .textContentType(.emailAddress)
            #if os(iOS)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            #endif
            .autocorrectionDisabled()
        SecureField("Password (8+ characters)", text: $password)
            .textContentType(creatingAccount ? .newPassword : .password)
            .onSubmit(primary)
        Button(action: primary) { wide(creatingAccount ? "Create account" : "Sign in") }
            .buttonStyle(.borderedProminent)
            .keyboardShortcut(.defaultAction)
            .disabled(email.isEmpty || password.count < 8)
        Button(creatingAccount ? "I already have an account" : "Create an account") { creatingAccount.toggle() }
            .buttonStyle(.borderless)
            .font(.callout)
    }

    private func primary() {
        let e = email.trimmingCharacters(in: .whitespaces).lowercased()
        Task {
            if creatingAccount { await auth.signUp(email: e, password: password) } else { await auth.signIn(email: e, password: password) }
        }
    }

    private func wide(_ s: String) -> some View {
        Text(s).frame(maxWidth: .infinity).padding(.vertical, 4)
    }
}

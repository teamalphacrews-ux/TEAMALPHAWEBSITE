import Foundation

/// The server remains Google's OAuth client. Only a one-time Studio ticket
/// returns to the system browser session. Its matching proof never enters it.
struct GoogleLogin {
    static let scheme = "com.studioxos.mobile.beta"
    static let startURL = URL(string: "https://\(StudioConfiguration.apiHost)/api/saas/oauth/google/start")!
    static let lifetime: TimeInterval = 600
    let authorizationURL: URL
    let proof: String

    enum Failure: String, Error {
        case unavailable = "Google sign-in is temporarily unavailable. Please try again."
        case rollout = "Google sign-in for iPhone is waiting for a server update. You can still sign in with email."
        case cancelled = "Google sign-in was cancelled."
        case expired = "Google sign-in expired. Please start again."
        case invalid = "Google sign-in could not be verified. Please start again."
    }
    private struct Start: Decodable {
        let authorizationUrl: String
        let browserProof: String
        let channel: String?
    }
    private static func isCode(_ value: String?) -> Bool {
        guard let value, value.utf8.count == 64 else { return false }
        return value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    init(data: Data) throws {
        guard data.count <= 16384, let start = try? JSONDecoder().decode(Start.self, from: data),
              Self.isCode(start.browserProof) else { throw Failure.invalid }
        // Browser-only deployments complete in a different tab, losing the proof.
        guard start.channel == "ios" else { throw Failure.rollout }
        guard let parts = URLComponents(string: start.authorizationUrl),
              parts.scheme == "https", parts.percentEncodedHost == "accounts.google.com",
              parts.user == nil, parts.password == nil, parts.port == nil, parts.fragment == nil,
              parts.percentEncodedPath == "/o/oauth2/v2/auth", let url = parts.url else { throw Failure.invalid }

        var parameters = [String: String]()
        for item in parts.queryItems ?? [] {
            guard let value = item.value, parameters[item.name] == nil else { throw Failure.invalid }
            parameters[item.name] = value
        }
        guard parameters.count == 9,
              parameters["client_id"]?.range(of: #"^[a-z0-9-]+\.apps\.googleusercontent\.com\z"#, options: .regularExpression) != nil,
              parameters["redirect_uri"] == "https://\(StudioConfiguration.apiHost)/api/saas/oauth/google/callback",
              parameters["response_type"] == "code",
              parameters["scope"]?.replacingOccurrences(of: "+", with: " ") == "openid email profile",
              parameters["prompt"] == "select_account",
              Self.isCode(parameters["state"]), Self.isCode(parameters["nonce"]),
              parameters["code_challenge_method"] == "S256",
              parameters["code_challenge"]?.range(of: #"^[A-Za-z0-9_-]{43}\z"#, options: .regularExpression) != nil
        else { throw Failure.invalid }
        authorizationURL = url
        proof = start.browserProof
    }

    static func ticket(from callback: URL) throws -> String {
        let prefix = scheme + "://oauth/google#"
        guard callback.absoluteString.hasPrefix(prefix) else { throw Failure.invalid }
        let fragment = String(callback.absoluteString.dropFirst(prefix.count))
        switch fragment {
        case "error=cancelled": throw Failure.cancelled
        case "error=expired": throw Failure.expired
        case "error=unavailable": throw Failure.unavailable
        default:
            let value = String(fragment.dropFirst("ticket=".count))
            guard fragment.hasPrefix("ticket="), isCode(value) else { throw Failure.invalid }
            return value
        }
    }
}

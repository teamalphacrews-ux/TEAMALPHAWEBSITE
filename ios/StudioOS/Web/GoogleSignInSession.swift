import AuthenticationServices
import UIKit

private final class NoLoginRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// Each run belongs to the main login document. Never accept provider URLs,
/// callback destinations, or identity data from JavaScript.
@MainActor
final class GoogleSignInSession {
    typealias Reply = (Any?, String?) -> Void
    private var reply: Reply?
    private var browser: ASWebAuthenticationSession?
    private var startTask: Task<Void, Never>?
    private var timeout: Task<Void, Never>?

    func start(presenter: StudioWebController, reply: @escaping Reply) {
        self.reply = reply
        let deadline = Date().addingTimeInterval(GoogleLogin.lifetime)
        timeout = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(GoogleLogin.lifetime)) } catch { return }
            self?.cancel(.expired)
        }
        startTask = Task { [weak self, weak presenter] in
            do {
                let login = try await Self.requestLogin()
                guard let self, self.reply != nil else { return }
                guard let presenter, presenter.readyForGoogleLogin else { self.cancel(); return }
                let session = ASWebAuthenticationSession(url: login.authorizationURL, callbackURLScheme: GoogleLogin.scheme) { [weak self, weak presenter] url, error in
                    Task { @MainActor in
                        guard let self, self.reply != nil else { return }
                        self.browser = nil
                        guard let url, error == nil else {
                            self.cancel((error as? ASWebAuthenticationSessionError)?.code == .canceledLogin ? .cancelled : .unavailable)
                            return
                        }
                        guard presenter?.onGoogleLoginPage == true else { self.cancel(); return }
                        guard Date() < deadline else { self.cancel(.expired); return }
                        do {
                            let ticket = try GoogleLogin.ticket(from: url)
                            self.finish(["ticket": ticket, "browserProof": login.proof], nil)
                        } catch { self.cancel(error as? GoogleLogin.Failure ?? .invalid) }
                    }
                }
                session.presentationContextProvider = presenter
                session.prefersEphemeralWebBrowserSession = true
                self.browser = session
                if !session.start() { self.cancel(.unavailable) }
            } catch {
                self?.cancel(error as? GoogleLogin.Failure ?? .unavailable)
            }
        }
    }

    private static func requestLogin() async throws -> GoogleLogin {
        var request = URLRequest(url: GoogleLogin.startURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 25)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"{"purpose":"login","channel":"ios"}"#.utf8)
        let client = URLSession(configuration: .ephemeral)
        defer { client.invalidateAndCancel() }
        let (data, response) = try await client.data(for: request, delegate: NoLoginRedirects())
        guard response.url == GoogleLogin.startURL, (response as? HTTPURLResponse)?.statusCode == 200,
              response.mimeType == "application/json" else { throw GoogleLogin.Failure.unavailable }
        return try GoogleLogin(data: data)
    }

    func cancel(_ reason: GoogleLogin.Failure = .cancelled) { finish(nil, reason.rawValue) }

    private func finish(_ value: Any?, _ error: String?) {
        guard let reply else { return }
        self.reply = nil
        timeout?.cancel()
        startTask?.cancel()
        browser?.cancel()
        browser = nil
        reply(value, error)
    }
}

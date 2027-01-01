import Foundation

var checks = 0
func check(_ condition: @autoclosure () -> Bool, _ message: String) {
    precondition(condition(), message); checks += 1
}
func config(_ web: String = "https://studioxos.com", _ api: String = "https://studio-x-os-api.onrender.com", verified: Bool = true, debug: Bool = false, start: String = "/studio-os/login") -> StudioConfiguration {
    StudioConfiguration(apiURL: URL(string: api)!, webURL: URL(string: web)!, startPath: start, backendVerified: verified, releaseChannel: "beta", debugBuild: debug)
}
check(config().validationError == nil, "Explicit beta accepts owned HTTPS origins")
check(config(verified: false).validationError != nil, "Release blocks unverified backend")
for endpoint in ["https://unconfigured.invalid", "https://localhost", "https://studio.test", "https://example.com", "https://sub.example.com", "https://teamalpha.photography", "https://team-alpha-api.onrender.com", "https://127.0.0.1", "https://192.168.1.2", "https://[::1]", "https://2130706433", "http://studioxos.com", "https://user:password@studioxos.com", "https://studioxos.com/path", "https://studioxos.com?q=1", "https://studioxos.com/#secret", "https://studioxos.com:444", "https://studioxos.com."] {
    check(config(endpoint, debug: true).validationError != nil, "Debug must reject unapproved origins")
    check(config(endpoint).validationError != nil, "Reject web: " + endpoint)
    check(config("https://studioxos.com", endpoint).validationError != nil, "Reject api: " + endpoint)
}
for path in ["/auth", "//evil.com", "/admin", "/native-preview/start", "/studio-os/login?preview=1", "/studio-os/login#token"] {
    check(config(start: path).validationError != nil, "Release start route rejected")
}
check(config(debug: true, start: "/native-preview/start").validationError != nil, "No fixture auto-login")
check(config(verified: false, debug: true).validationError == nil, "Debug uses hosted login")
check(config().startURL.absoluteString == "https://studioxos.com/studio-os/login", "Commercial start URL")
for url in ["https://studioxos.com", "https://studioxos.com:443/admin", "https://STUDIOXOS.COM/admin/contacts?q=1#here"] {
    check(StudioConfiguration.isWorkspacePage(URL(string: url)!), "Allow studio web page")
}
for url in ["https://api.studioxos.com/admin", "https://studioxos.com.example.org/", "https://studioxos.com:444", "https://studioxos.com./admin", "https://studio-x-os-api.onrender.com", "https://someone@studioxos.com/hello", "file:///tmp/document", "data:text/html,1", "about:blank", "blob:https://studioxos.com/id", "http://studioxos.com", "https://studioxos.com@other.example"] {
    check(!StudioConfiguration.isWorkspacePage(URL(string: url)!), "Deny non-workspace page " + url)
}
check(StudioConfiguration.isWorkspaceOrigin(scheme: "https", host: "studioxos.com", port: 0), "WebKit default port")
check(!StudioConfiguration.isWorkspaceOrigin(scheme: "https", host: "studioxos.com", port: 444), "Block wrong WebKit port")
check(!StudioConfiguration.isWorkspaceOrigin(scheme: "http", host: "studioxos.com", port: 80), "Block insecure scheme")
check(!StudioConfiguration.isWorkspaceOrigin(scheme: "https", host: "dev.studioxos.com", port: 443), "Block non-canonical host")
check(StudioConfiguration.isWorkspaceDownload(URL(string: "blob:https://studioxos.com/id")!), "Allow same-origin file")
check(!StudioConfiguration.isWorkspaceDownload(URL(string: "blob:https://foreign.example/id")!), "Reject cross-origin file")
check(!StudioConfiguration.isWorkspaceDownload(URL(string: "blob:blob:https://studioxos.com/id")!), "Reject nested file URL")
var production = config(); production.releaseChannel = "production"
check(production.validationError != nil, "Beta cannot claim production channel")
// Use the same encoding as the server's URLSearchParams, with synthetic data.
let code = String(repeating: "a", count: 64)
let challenge = String(repeating: "x", count: 43)
let googleURL = "https://accounts.google.com/o/oauth2/v2/auth?client_id=test-app.apps.googleusercontent.com&redirect_uri=https%3A%2F%2Fstudio-x-os-api.onrender.com%2Fapi%2Fsaas%2Foauth%2Fgoogle%2Fcallback&response_type=code&scope=openid+email+profile&state=\(code)&nonce=\(code)&prompt=select_account&code_challenge_method=S256&code_challenge=\(challenge)"
func login(_ url: String, channel: String? = "ios", proof: String = code) throws -> GoogleLogin {
    var response = ["authorizationUrl": url, "browserProof": proof]
    response["channel"] = channel
    return try GoogleLogin(data: JSONSerialization.data(withJSONObject: response))
}
let request = try login(googleURL)
check(request.authorizationURL.absoluteString == googleURL && request.proof == code, "Valid Google handoff")
check((try? login(googleURL, proof: "short")) == nil, "Reject a missing browser proof")
check((try? login(googleURL, channel: nil)) == nil, "A web-only server cannot finish a mobile sign-in")
check((try? login(googleURL, channel: "web")) == nil, "Incorrect channel")
for (from, to) in [
    ("accounts.google.com", "accounts.google.com.invalid"), ("https:", "http:"),
    ("accounts.google.com", "username@accounts.google.com"), ("accounts.google.com", "accounts.google.com:444"),
    ("v2/auth", "v2/auth/extra"), ("google%2Fcallback", "apple%2Fcallback"),
    ("studio-x-os-api.onrender.com", "example.invalid"), ("S256", "plain"),
    ("state=", "state=z"), ("nonce=", "missing_nonce="), ("code_challenge=", "code_challenge=!"),
    ("test-app.apps", "test-app.invalid"), ("openid+email+profile", "openid+email+profile+calendar"),
    ("type=code", "type=token"), ("select_account", "none")
] {
    check((try? login(googleURL.replacingOccurrences(of: from, with: to))) == nil, "Bad Google request field: " + from)
}
for extra in ["#fragment", "&state=" + code, "&redirect_uri=https://example.invalid", "&extra=1"] {
    check((try? login(googleURL + extra)) == nil, "Reject ambiguous requests")
}
let callbackRoot = "com.studioxos.mobile.beta://oauth/google"
let successURL = callbackRoot + "#ticket=" + code
func returnedTicket(_ url: String) -> String? {
    guard let url = URL(string: url) else { return nil }
    return try? GoogleLogin.ticket(from: url)
}
check(returnedTicket(successURL) == code, "Recognize one native ticket")
for url in [
    successURL + "&ticket=" + code, successURL + "&error=cancelled", successURL + "a",
    callbackRoot + "?ticket=" + code, callbackRoot + "#ticket=" + code.uppercased(),
    callbackRoot + "#ticket=bad", callbackRoot + "#token=" + code,
    successURL.replacingOccurrences(of: "//oauth", with: "//oauth.example.com"),
    successURL.replacingOccurrences(of: "//oauth", with: "//user@oauth"),
    successURL.replacingOccurrences(of: "/google#", with: "/google/other#"),
    successURL.replacingOccurrences(of: GoogleLogin.scheme, with: "https")
] { check(returnedTicket(url) == nil, "Reject invalid mobile return") }
for (reason, expected): (String, GoogleLogin.Failure) in [
    ("cancelled", .cancelled), ("expired", .expired), ("unavailable", .unavailable), ("verification_failed", .invalid)
] {
    do {
        _ = try GoogleLogin.ticket(from: URL(string: callbackRoot + "#error=" + reason)!)
        fatalError("Provider failure accepted")
    } catch { check((error as? GoogleLogin.Failure) == expected, "Recognize fixed return error") }
}
// WebKit must receive one result even when UIKit dismisses without a tap.
do {
    var confirmations = [Bool]()
    let reply = ScriptDialogReply(fallback: false) { confirmations.append($0) }
    reply.cancel()
    reply.finish(true)
    reply.cancel()
    check(confirmations == [false], "Background cancels confirm exactly once")
    let accepted = ScriptDialogReply(fallback: false) { confirmations.append($0) }
    accepted.finish(true)
    accepted.cancel()
    check(confirmations == [false, true], "Dismissal cannot override an accepted confirm")

    var prompts = [String?]()
    var prompt: ScriptDialogReply<String?>? = ScriptDialogReply(fallback: nil) { prompts.append($0) }
    prompt?.finish("sample")
    prompt = nil
    check(prompts == ["sample"], "Submitted text delivered once")
    prompt = ScriptDialogReply(fallback: nil) { prompts.append($0) }
    prompt = nil
    check(prompts == ["sample", nil], "Discarded prompt returns nil")

    var alerts = 0
    var alert: ScriptDialogReply<Void>?
    alert = ScriptDialogReply(fallback: ()) { _ in alerts += 1; alert?.cancel() }
    alert?.cancel()
    alert = nil
    check(alerts == 1, "Alert cleanup is reentrant")
}

for filename in ["invoice.pdf", "Mira 2027.JPG", "ಬೆಂಗಳೂರು.jpg", "शादी.json", "婚礼.png", "Événement.pdf"] {
    check(StudioDownloadName.sanitized(filename) == filename, "Keep safe Unicode filename: " + filename)
}
check(StudioDownloadName.sanitized("../../A/B.pdf") == "B.pdf", "Discard directories")
check(StudioDownloadName.sanitized("C:\\folder\\archive.json") == "archive.json", "Discard Windows directories")
check(StudioDownloadName.sanitized("a\u{202E}b.pdf") == "a-b.pdf", "Strip direction controls")
check(StudioDownloadName.sanitized("..") == "Studio-X-OS-file", "Disallow parent name")
check(StudioDownloadName.sanitized(".hidden.pdf") == "Studio-X-OS-file.pdf", "Keep type on hidden file fallback")
for unit in ["p", "婚", "ಶಾ", "e\u{301}"] {
    let value = StudioDownloadName.sanitized(String(repeating: unit, count: 160) + ".PDF")
    check(value.count <= 120 && value.utf8.count <= 240, "Limit download characters and UTF-8 bytes")
    check(value.hasSuffix(".PDF") && value.dropLast(4).allSatisfy { $0 == unit.first! }, "Preserve extension and whole graphemes")
}
check(StudioConfiguration.connectionSettingsURL("gmail")?.absoluteString == "https://studioxos.com/admin/email", "Gmail opens only the inbox")
check(StudioConfiguration.connectionSettingsURL("drive")?.absoluteString == "https://studioxos.com/admin/integrations#drive", "Drive opens only integration settings")
check(StudioConfiguration.connectionSettingsURL("https://example.invalid") == nil, "Reject arbitrary destinations")
check(StudioConfiguration.connectionSettingsURL("gmail?account=demo") == nil, "No account hints in browser links")
print("Native configuration: \(checks) checks passed")

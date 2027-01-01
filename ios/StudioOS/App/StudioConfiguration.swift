import Foundation

/// The native bridge is only available on the commercial workspace origin.
struct StudioConfiguration {
    let apiURL: URL
    let webURL: URL
    var startPath = "/studio-os/login"
    var backendVerified = false
    var releaseChannel = "beta"
    var debugBuild = false

    static let current: StudioConfiguration = {
        let info = Bundle.main.infoDictionary ?? [:]
        let fallback = URL(string: "https://unconfigured.invalid")!
        var value = StudioConfiguration(
            apiURL: URL(string: info["STUDIO_API_URL"] as? String ?? "") ?? fallback,
            webURL: URL(string: info["STUDIO_WEB_URL"] as? String ?? "") ?? fallback,
            startPath: info["STUDIO_START_PATH"] as? String ?? "",
            backendVerified: (info["STUDIO_COMMERCIAL_BACKEND_VERIFIED"] as? Bool) == true || (info["STUDIO_COMMERCIAL_BACKEND_VERIFIED"] as? String) == "true",
            releaseChannel: info["STUDIO_RELEASE_CHANNEL"] as? String ?? ""
        )
        #if DEBUG
        value.debugBuild = true
        #endif
        return value
    }()

    static let webHost = "studioxos.com"
    static let apiHost = "studio-x-os-api.onrender.com"

    // Browser setup uses a separate sign-in. Never forward a web-provided URL,
    // account identifier, session token or OAuth ticket to another app.
    static func connectionSettingsURL(_ service: String) -> URL? {
        switch service {
        case "gmail": return URL(string: "https://" + webHost + "/admin/email")
        case "drive": return URL(string: "https://" + webHost + "/admin/integrations#drive")
        default: return nil
        }
    }

    static func isWorkspacePage(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && url.host?.lowercased() == webHost &&
            url.user == nil && url.password == nil && (url.port == nil || url.port == 443)
    }

    static func isWorkspaceOrigin(scheme: String, host: String, port: Int) -> Bool {
        scheme == "https" && host.lowercased() == webHost && (port == 0 || port == 443)
    }

    /// A temporary file can be downloaded, but cannot navigate the app or acquire a bridge.
    static func isWorkspaceDownload(_ url: URL) -> Bool {
        if url.scheme == "blob", let inner = URL(string: String(url.absoluteString.dropFirst(5))) {
            return isWorkspacePage(inner)
        }
        return isWorkspacePage(url)
    }

    var validationError: String? {
        guard webURL.absoluteString == "https://" + Self.webHost,
              apiURL.absoluteString == "https://" + Self.apiHost else {
            return "Configure the approved Studio X OS website and API before opening the beta."
        }
        guard releaseChannel == "beta", startPath == "/studio-os/login" else {
            return "This build requires the Studio X OS beta sign-in route."
        }
        guard debugBuild || backendVerified else {
            return "The commercial backend still needs verification before distribution."
        }
        return nil
    }

    var startURL: URL { URL(string: startPath, relativeTo: webURL)?.absoluteURL ?? webURL }
}

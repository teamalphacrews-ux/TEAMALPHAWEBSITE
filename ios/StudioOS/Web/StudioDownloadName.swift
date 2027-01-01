import Foundation

/// Use a single visible path component. Reserve room for the type suffix so
/// Files and the share sheet can still recognize long, localized downloads.
enum StudioDownloadName {
    static func sanitized(_ proposed: String) -> String {
        let fallback = "Studio-X-OS-file"
        let leaf = proposed.split(omittingEmptySubsequences: false) { $0 == "/" || $0 == "\\" }.last ?? ""
        let normalized = String(leaf).precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var stem = normalized[...]
        var suffix = ""
        if let dot = normalized.lastIndex(of: ".") {
            let ext = normalized[normalized.index(after: dot)...]
            if (1...16).contains(ext.utf8.count), ext.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) {
                suffix = "." + ext
                stem = normalized[..<dot]
            }
        }

        let allowed = CharacterSet.alphanumerics.union(.nonBaseCharacters).union(CharacterSet(charactersIn: "._ -"))
        let trimmed = CharacterSet(charactersIn: " .")
        var name = ""
        var bytes = suffix.utf8.count
        var remaining = 120 - suffix.count
        for character in stem {
            let part = character.unicodeScalars.allSatisfy { allowed.contains($0) } ? String(character) : "-"
            guard remaining > 0, bytes + part.utf8.count <= 240 else { break }
            name += part
            bytes += part.utf8.count
            remaining -= 1
        }
        name = name.trimmingCharacters(in: trimmed)
        if name.isEmpty || normalized.hasPrefix(".") { name = fallback }
        return name + suffix
    }
}

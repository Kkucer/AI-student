import AppKit

enum BubbleTransparency {
    static let key = "readerBubbleTransparency"
    static let changed = Notification.Name("app.whyboard.workbench.bubbleTransparency")
    static let initial = 50

    static func read(_ stored: Any?) -> Int {
        guard let value = stored as? Int, (0...100).contains(value) else { return initial }
        return value
    }
}

struct WorkspaceAppearance {
    static let key = "workspaceAppearance"
    static let changed = Notification.Name("app.whyboard.workbench.appearance")
    let paper: String
    let action: String
    let ink: String
    let dark: Bool
    let paused: Bool
    var style: NSAppearance? { NSAppearance(named: dark ? .darkAqua : .aqua) }

    init?(_ value: String) {
        let parts = value.components(separatedBy: ":")
        guard parts.count == 3, parts[0] == "appearance", ["0", "1"].contains(parts[2]) else { return nil }
        paused = parts[2] == "1"
        switch parts[1] {
        case "dark":  (paper, action, ink, dark) = ("0c1b22", "a6dcea", "c2e7fa", true)
        case "light": (paper, action, ink, dark) = ("fffdf5", "ffd335", "183370", false)
        case "pine":  (paper, action, ink, dark) = ("0d241e", "99e8bd", "c3f3d7", true)
        case "sky":   (paper, action, ink, dark) = ("f1f7ff", "81c4ff", "155aa2", false)
        case "ember": (paper, action, ink, dark) = ("291d2f", "ffb396", "ffd5ad", true)
        case "mint":  (paper, action, ink, dark) = ("effaf4", "6adbb7", "08674f", false)
        case "newyear": (paper, action, ink, dark) = ("fff8f6", "f4aca1", "96363d", false)
        case "rain":  (paper, action, ink, dark) = ("111f35", "ffd092", "d8ebff", true)
        default: return nil
        }
    }

    static func color(_ hex: String) -> NSColor {
        let rgb = Int(hex, radix: 16)!
        return NSColor(srgbRed: CGFloat(rgb >> 16)/255, green: CGFloat((rgb >> 8) & 255)/255, blue: CGFloat(rgb & 255)/255, alpha: 1)
    }
}

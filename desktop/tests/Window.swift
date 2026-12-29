import AppKit
import WebKit

// Build this alongside workbench/*.swift with -D WINDOW_TEST. No local server or
// accessibility permission is needed to inspect and operate the test window.
@MainActor func checkWindow(_ window: NSWindow, _ page: WKWebView) {
    func checkControls() {
        window.layoutIfNeeded()
        let content = window.contentView!
        let frame = content.superview!
        precondition(window.titleVisibility == .hidden && window.isMovable)
        precondition(page.frame == content.bounds && !page.isHidden)
        for kind: NSWindow.ButtonType in [.closeButton, .miniaturizeButton, .zoomButton] {
            let button = window.standardWindowButton(kind)!
            let box = button.convert(button.bounds, to: frame)
            let hit = frame.hitTest(NSPoint(x: box.midX, y: box.midY))
            print("button", kind.rawValue, box, "hit:", String(describing: hit))
            precondition(button.isEnabled && !button.isHiddenOrHasHiddenAncestor)
            precondition(!box.intersects(content.frame))
            precondition(hit === button || hit?.isDescendant(of: button) == true)
        }
        let bar = NSRect(x: 0, y: content.frame.maxY, width: min(440, frame.bounds.width), height: frame.bounds.height - content.frame.maxY)
        if let image = frame.bitmapImageRepForCachingDisplay(in: bar) {
            frame.cacheDisplay(in: bar, to: image)
            try? image.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "desktop/build/titlebar.png"))
        }
    }
    DispatchQueue.main.async {
        checkControls()
        let origin = window.frame.origin
        window.setFrameOrigin(NSPoint(x: origin.x + 8, y: origin.y + 8))
        precondition(window.frame.origin != origin)
        window.setContentSize(NSSize(width: 720, height: 520))
        checkControls()
        let size = window.frame.size
        window.performZoom(nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            precondition(window.frame.size != size)
            checkControls()
            window.standardWindowButton(.miniaturizeButton)!.performClick(nil)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                precondition(window.isMiniaturized)
                window.deminiaturize(nil)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                    precondition(window.isVisible && !window.isMiniaturized)
                    checkControls()
                    window.standardWindowButton(.closeButton)!.performClick(nil)
                    precondition(!window.isVisible)
                    print("PASS: title bar hit testing, move, resize, zoom, minimize, restore and close")
                    NSApp.terminate(nil)
                }
            }
        }
    }
}

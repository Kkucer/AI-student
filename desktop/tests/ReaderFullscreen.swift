import AppKit
import WebKit

// Compile with -D WINDOW_TEST in a disposable workbench bundle, leaving the
// real embedded reader intact. Only inspect that process's panel bounds.
@MainActor func checkWindow(_ window:NSWindow,_ page:WKWebView){
    Task { @MainActor in
        let readerURL=Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Whyboard 伴读.app")
        let config=NSWorkspace.OpenConfiguration()
        config.activates=false;config.createsNewApplicationInstance=true
        guard let reader=try? await NSWorkspace.shared.openApplication(at:readerURL,configuration:config) else {fatalError("Reader launch failed")}
        func visible()->Bool {
            let windows=CGWindowListCopyWindowInfo(.optionOnScreenOnly,kCGNullWindowID) as? [[String:Any]] ?? []
            return windows.contains{ info in
                guard info[kCGWindowOwnerPID as String] as? pid_t == reader.processIdentifier,
                      let bounds=info[kCGWindowBounds as String] as? [String:CGFloat] else {return false}
                return bounds["Width"]==500 && bounds["Height"]==50
            }
        }
        func expect(_ test:()->Bool,_ description:String) async {
            for _ in 0..<100 {
                if test(){print("PASS",description);return}
                try? await Task.sleep(nanoseconds:80_000_000)
            }
            reader.terminate();fatalError(description)
        }
        await expect(visible,"Reader initially visible")
        NSApp.activate(ignoringOtherApps:true)
        window.makeKeyAndOrderFront(nil)
        window.toggleFullScreen(nil)
        await expect({window.styleMask.contains(.fullScreen) && window.isOnActiveSpace && !visible() && !reader.isTerminated},"Reader hidden on full screen Space")
        try? await Task.sleep(nanoseconds:1_200_000_000)
        precondition(!visible())
        window.toggleFullScreen(nil)
        await expect({!window.styleMask.contains(.fullScreen) && visible()},"Reader restored after full screen")
        reader.terminate()
        await expect({reader.isTerminated},"Reader exited")
        NSApp.terminate(nil)
    }
}

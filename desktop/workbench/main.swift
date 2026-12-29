import AppKit
import WebKit

final class Workbench: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    private let server = Server()
    private var main: NSWindow!
    private var web: WKWebView!
    private var pairing: NSWindow?
    private var pendingPair: URL?
    private let readerURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Whyboard 伴读.app")
    private let spinner = NSProgressIndicator()
    private let testing = CommandLine.arguments.contains("--smoke-test")
    private lazy var store: WKWebsiteDataStore = testing ? .nonPersistent() : .default()
    private var failed = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenus()
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        (main, web) = window(title: "Whyboard", width: min(1420, screen.width - 48), height: min(940, screen.height - 76))
        main.minSize = NSSize(width: 720, height: 520)
        if !testing { main.setFrameAutosaveName("WhyboardWorkspace") }
        // A previously saved frame can extend behind the Dock or beyond the screen.
        let visible = main.screen?.visibleFrame ?? screen
        var frame = main.frame
        frame.size.width = min(frame.width, visible.width)
        frame.size.height = min(frame.height, visible.height)
        frame.origin.x = max(visible.minX, min(frame.minX, visible.maxX - frame.width))
        frame.origin.y = max(visible.minY, min(frame.minY, visible.maxY - frame.height))
        main.setFrame(frame, display: false)
        web.allowsBackForwardNavigationGestures = true
        web.isHidden = true
        spinner.style = .spinning
        spinner.sizeToFit()
        spinner.frame.origin = NSPoint(x: web.bounds.midX - spinner.frame.width/2, y: web.bounds.midY - spinner.frame.height/2)
        spinner.autoresizingMask = [.minXMargin, .maxXMargin, .minYMargin, .maxYMargin]
        main.contentView?.addSubview(spinner)
        spinner.startAnimation(nil)
        main.makeKeyAndOrderFront(nil)
        #if WINDOW_TEST
        revealPage(web)
        checkWindow(main, web)
        #else
        if !testing { NSApp.activate(ignoringOtherApps: true) }
        server.start(onReady: { [weak self] in
            self?.learn()
            self?.showPairing()
        }, onError: { [weak self] message in self?.fail(message) })
        #endif
    }

    private func window(title: String, width: CGFloat, height: CGFloat) -> (NSWindow, WKWebView) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.userContentController.add(self, name: "printPage")
        config.userContentController.addUserScript(WKUserScript(source: "window.print = () => window.webkit.messageHandlers.printPage.postMessage(document.title)", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let rect = NSRect(x: 0, y: 0, width: width, height: height)
        let view = WKWebView(frame: rect, configuration: config)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.autoresizingMask = [.width, .height]
        let window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = title
        window.titleVisibility = .hidden
        window.collectionBehavior = [.fullScreenPrimary]
        // Keep both the page and its loading indicator inside the content area.
        // AppKit owns the surrounding frame, including title bar and window controls.
        window.contentView?.addSubview(view)
        window.isReleasedWhenClosed = false
        window.center()
        return (window, view)
    }

    private func installMenus() {
        let bar = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            let menu = NSMenu(title: title)
            bar.addItem(item)
            item.submenu = menu
            return menu
        }
        let app = menu("Whyboard")
        app.addItem(withTitle: "关于 Whyboard", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "设置…", action: #selector(settings), keyEquivalent: ",").target = self
        app.addItem(withTitle: "隐藏 Whyboard", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出 Whyboard", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu("文件")
        if FileManager.default.fileExists(atPath: readerURL.path) {
            file.addItem(withTitle: "打开桌面伴读", action: #selector(reader), keyEquivalent: "b").target = self
        }
        file.addItem(withTitle: "在浏览器中打开", action: #selector(browser), keyEquivalent: "").target = self
        file.addItem(.separator())
        file.addItem(withTitle: "打印…", action: #selector(printPage), keyEquivalent: "p").target = self
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = menu("编辑")
        for (title, action, key) in [("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("拷贝", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let view = menu("显示")
        for (title, action, key) in [("学习", #selector(learn), "1"), ("后退", #selector(back), "["), ("前进", #selector(forward), "]"), ("重新载入", #selector(reload), "r"), ("放大", #selector(zoomIn), "="), ("缩小", #selector(zoomOut), "-"), ("实际大小", #selector(resetZoom), "0")] {
            view.addItem(withTitle: title, action: action, keyEquivalent: key).target = self
        }
        let windows = menu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = bar
    }

    private var learningURL: URL { server.origin.appendingPathComponent("learn") }
    @objc private func learn() { go(learningURL) }
    @objc private func settings() { go(server.origin.appendingPathComponent("settings")) }
    @objc private func browser() { if server.ready { NSWorkspace.shared.open(learningURL) } }
    @objc private func reader() { NSWorkspace.shared.open(readerURL) }
    @objc private func back() { web.goBack() }
    @objc private func forward() { web.goForward() }
    @objc private func reload() { web.reload() }
    @objc private func zoomIn() { web.pageZoom = min(2, web.pageZoom + 0.1) }
    @objc private func zoomOut() { web.pageZoom = max(0.6, web.pageZoom - 0.1) }
    @objc private func resetZoom() { web.pageZoom = 1 }
    @objc private func printPage() { printDocument(web.title ?? "Whyboard") }
    private func printDocument(_ title: String) {
        let job = web.printOperation(with: NSPrintInfo.shared)
        job.jobTitle = title
        job.runModal(for: main, delegate: nil, didRun: nil, contextInfo: nil)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.webView === web, message.frameInfo.isMainFrame, let title = message.body as? String { printDocument(title) }
    }

    private func go(_ url: URL) {
        guard server.ready else { return }
        main.makeKeyAndOrderFront(nil)
        web.load(URLRequest(url: url))
    }
    private func local(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == server.origin.host && url.port == server.origin.port && url.user == nil && url.password == nil
    }
    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.first, local(url), url.path == "/companion", url.query == nil,
              url.fragment?.range(of: #"^port=\d{4,5}&token=[a-f0-9]{64}$"#, options: .regularExpression) != nil else { return }
        pendingPair = url
        showPairing()
    }
    private func showPairing() {
        guard server.ready, let url = pendingPair else { return }
        pendingPair = nil
        pairing?.close()
        let (panel, page) = window(title: "连接桌面伴读", width: 780, height: 520)
        pairing = panel
        panel.delegate = self
        panel.makeKeyAndOrderFront(nil)
        page.load(URLRequest(url: url))
    }
    func windowWillClose(_ notification: Notification) {
        if notification.object as? NSWindow === pairing { pairing = nil }
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.shouldPerformDownload && (url.scheme == "blob" || local(url)) { decisionHandler(.download); return }
        if local(url) && action.targetFrame != nil { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if local(url) { go(url) }
        else if action.navigationType == .linkActivated && ["http", "https", "mailto"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    }
    func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let picker = NSOpenPanel()
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.canChooseDirectories = parameters.allowsDirectories
        picker.beginSheetModal(for: view.window ?? main) { result in completionHandler(result == .OK ? picker.urls : nil) }
    }
    func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: main) { result in completionHandler(result == .OK ? panel.url : nil) }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if (error as NSError).code != NSURLErrorCancelled { NSAlert(error: error).runModal() }
    }
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        guard view === web else { return }
        revealPage(view)
        if testing { smokeTest(view) }
    }
    private func revealPage(_ view: WKWebView) {
        spinner.stopAnimation(nil)
        spinner.removeFromSuperview()
        view.isHidden = false
        main.makeFirstResponder(view)
    }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled && view === web { fail(error.localizedDescription) }
    }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

    private func fail(_ message: String) {
        guard !failed else { return }
        failed = true
        if testing { fputs(message + "\n", stderr); server.stop(); exit(1) }
        let alert = NSAlert()
        alert.messageText = "无法打开 Whyboard"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }
    private func smokeTest(_ view: WKWebView) {
        let routes = ["/learn", "/library", "/map", "/settings"]
        guard let path = view.url?.path, let index = routes.firstIndex(of: path) else { fail("Unexpected URL"); return }
        view.callAsyncJavaScript("""
            const settings = await (await fetch('/api/tutor/settings')).json();
            const ocr = await (await fetch('/api/material/recognize')).json();
            if (settings.scope !== 'local' || !ocr.available || !document.querySelector('nav') || document.body.innerText.includes('Application error')) throw Error('Page unavailable');
            const brand = document.querySelector('.wb-brand');
            if (!brand || brand.closest('a, button') || document.querySelector('.wb-header-back, .wb-home-page, a[href="/"]')) throw Error('Desktop navigation mismatch');
            if (location.pathname === '/learn') {
                const root = await fetch('/');
                if (new URL(root.url).pathname !== '/learn' || !document.querySelector('.wb-composer')) throw Error('Expected learning page');
                const toggle = document.querySelector('.wb-theme-control');
                const before = document.documentElement.dataset.theme;
                toggle.click();
                if (document.documentElement.dataset.theme === before) throw Error('Learning controls unavailable');
                localStorage.setItem('test', 'ok');
            }
            if (localStorage.getItem('test') !== 'ok') throw Error('Storage unavailable');
            return document.title + ' (configured: ' + settings.configured + ')';
            """, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .failure(let error): self.fail("\(path): \(error)")
            case .success(let title):
                print(path, title)
                if index + 1 < routes.count { self.go(self.server.origin.appendingPathComponent(routes[index + 1])) }
                else { NSApp.terminate(nil) }
            }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { main.makeKeyAndOrderFront(nil); return true }
    func applicationWillTerminate(_ notification: Notification) { server.stop() }
}

let app = NSApplication.shared
let delegate = Workbench()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()

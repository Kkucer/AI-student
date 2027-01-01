import AppKit
import WebKit

final class Workbench: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private var server = Server()
    private lazy var updates = Updates(testing: testing)
    private var switching = false
    private var main: NSWindow!
    private var web: WKWebView!
    private let channel = ReaderChannel()
    private var readerPage: WKWebView?
    private var session: String?
    private var pendingPage: URL?
    private let readerURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Whyboard 伴读.app")
    private lazy var readerExecutable = readerURL.appendingPathComponent("Contents/MacOS/Reader").resolvingSymlinksInPath()
    private lazy var readerID = testing ? Bundle(url:readerURL)?.bundleIdentifier ?? "app.whyboard.reader" : "app.whyboard.reader"
    private let spinner = NSProgressIndicator()
    private let testing = CommandLine.arguments.contains("--smoke-test")
    private lazy var store: WKWebsiteDataStore = testing ? .nonPersistent() : .default()
    private var failed = false
    private var testStartup = false
    private var testRefreshed = false
    private var readerLaunchCallbacks: [(Bool) -> Void] = []
    private var launchingReader: Bool { !readerLaunchCallbacks.isEmpty }
    private var closingForUpdate = false
    private var quitting = false
    private var readerStartup: Bool {
        get { testing ? testStartup : UserDefaults.standard.bool(forKey: "openReaderAtLaunch") }
        set {
            if testing { testStartup = newValue }
            else { UserDefaults.standard.set(newValue, forKey: "openReaderAtLaunch") }
        }
    }
    private var readers: [NSRunningApplication] {
        NSRunningApplication.runningApplications(withBundleIdentifier: readerID).filter {
            !$0.isTerminated && $0.executableURL?.resolvingSymlinksInPath().path == readerExecutable.path
        }
    }
    private var runningReader: NSRunningApplication? { readers.first }
    private lazy var bubbleTransparency = testing ? BubbleTransparency.initial : BubbleTransparency.read(UserDefaults.standard.object(forKey: BubbleTransparency.key))
    private var notifyingBubble = false
    private var readerState: [String: Any] {
        ["startup": readerStartup, "running": runningReader != nil, "bubbleTransparency": bubbleTransparency]
    }
    private func setBubbleTransparency(_ value: Int) {
        guard value != bubbleTransparency else { return }
        bubbleTransparency = value
        guard !testing else { return }
        UserDefaults.standard.set(value, forKey: BubbleTransparency.key)
        // Coalesce drag events. The reader always reads the latest saved value.
        guard !notifyingBubble else { return }
        notifyingBubble = true
        DispatchQueue.main.asyncAfter(deadline: .now()+0.05) {
            self.notifyingBubble = false
            UserDefaults.standard.synchronize()
            DistributedNotificationCenter.default().postNotificationName(BubbleTransparency.changed, object: nil, userInfo: nil, deliverImmediately: true)
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenus()
        for event in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(readerChanged), name: event, object: nil)
        }
        let reader = readerURL.appendingPathComponent("Contents/MacOS/Reader")
        if !channel.start(reader: reader, receive: { [weak self] fragment in
            self?.session = fragment
            self?.connectReader()
        }) { NSLog("Whyboard: reader channel unavailable") }
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        (main, web) = window(title: "Whyboard", width: min(1420, screen.width - 48), height: min(940, screen.height - 76))
        main.delegate=self
        DistributedNotificationCenter.default().addObserver(self,selector:#selector(visibilityRequested(_:)),name:ReaderChannel.requestVisibility,object:nil,suspensionBehavior:.deliverImmediately)
        NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(visibilityRequested(_:)),name:NSWorkspace.activeSpaceDidChangeNotification,object:nil)
        if !testing, let value = UserDefaults.standard.string(forKey: WorkspaceAppearance.key), let theme = WorkspaceAppearance(value) {
            main.appearance = theme.style
        }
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
        updates.changed = { [weak self] in
            guard let self, self.web.url?.path == "/settings" else { return }
            self.web.evaluateJavaScript("window.dispatchEvent(new Event('whyboard-update'));void 0")
        }
        updates.canInstall = { [weak self] in self?.canUpdate == true }
        updates.prepareInstall = { [weak self] auto, finish in self?.prepareInstall(automatic:auto,finish:finish) }
        updates.activate = { [weak self] app, finish in self?.refreshServer(app,finish:finish) }
        updates.start { [weak self] app in self?.startService(app) }
        #endif
    }
    private var canUpdate: Bool {
        !switching && !quitting && !launchingReader && !web.isLoading &&
            web.url?.path == "/settings" && server.ready && main.attachedSheet == nil
    }
    private func checkSettings(_ finish:@escaping (Bool)->Void) {
        web.evaluateJavaScript("location.pathname === '/settings' && !!document.querySelector('.wb-settings-form') && !document.querySelector('.wb-settings-form[data-edited=true],.wb-settings-form fieldset:disabled,.wb-settings-form :focus')") { result,_ in
            finish(result as? Bool == true && self.canUpdate)
        }
    }
    // Only after verification and confirmation. Never force-quit an unresponsive
    // helper, or touch the companion running from a different installation.
    private func prepareInstall(automatic:Bool, finish:@escaping (String?)->Void) {
        let changed = "请先保存模型设置或完成授权，再安装更新。"
        let unavailable = "暂时无法确认伴读已退出，更新已保留，请稍后重试。"
        checkSettings { ready in
            guard ready else { finish(changed); return }
            guard let app = self.runningReader else { finish(nil); return }
            guard self.readers.count == 1 else { finish(unavailable); return }
            self.closingForUpdate = true
            let executable = self.readerURL.appendingPathComponent("Contents/MacOS/Reader")
            func done(_ reason:String?) {
                self.closingForUpdate = false
                finish(reason)
            }
            func waitForExit(_ remaining:Int) {
                if app.isTerminated && self.readers.isEmpty {
                    self.readerPage = nil; self.session = nil
                    self.checkSettings { safe in done(safe && self.readers.isEmpty ? nil : changed) }
                } else if remaining == 0 { done(unavailable) }
                else { DispatchQueue.main.asyncAfter(deadline:.now()+0.05) { waitForExit(remaining-1) } }
            }
            DispatchQueue.global(qos:.userInitiated).async {
                let result = ReaderChannel.requestExit(app,executable:executable,automatic:automatic)
                DispatchQueue.main.async {
                    switch result {
                    case .closing: waitForExit(100)
                    case .busy: done("伴读正在处理内容，任务完成后即可更新。")
                    case .draft: done("伴读有未发送的问题或选区，请先处理后再更新。")
                    case .reading: done("正在使用伴读，空闲后会自动更新。")
                    default: done(unavailable)
                    }
                }
            }
        }
    }
    private func startService(_ app:URL) {
        guard !quitting else { return }
        server.start(bundle:app,onReady: { [weak self] in
            guard let self else { return }
            self.go(self.pendingPage ?? self.learningURL)
            self.pendingPage = nil
            self.connectReader()
            guard !self.testing, !self.quitting else { return }
            let resumed = ReaderChannel.consumeResume(.standard, allowed: CGPreflightScreenCaptureAccess)
            if (self.readerStartup || resumed) && self.runningReader == nil {
                self.launchReader(afterPermission: resumed) { _ in }
            }
        }, onError: { [weak self] message in
            guard let self else { return }
            if self.updates.active != nil {
                self.updates.resetHot()
                self.server.stop { self.server = Server(); self.startService(Bundle.main.bundleURL) }
            } else { self.fail(message) }
        })
    }
    private func refreshServer(_ app:URL, finish:@escaping (Bool)->Void) {
        checkSettings { ready in
            guard ready, self.runningReader == nil else { finish(false); return }
            self.switching = true
            self.web.isHidden = true; self.main.contentView?.addSubview(self.spinner); self.spinner.startAnimation(nil)
            let original = self.updates.active?.app ?? Bundle.main.bundleURL
            func restart(_ root:URL, rollback:Bool) {
                self.server.stop {
                    guard !self.quitting else { return }
                    let next = Server(); self.server = next
                    var complete = false
                    func failed(_ text:String) {
                        if complete || rollback { self.fail(text); return }
                        complete = true; restart(original,rollback:true)
                    }
                    next.start(bundle:root,onReady:{
                        let url = next.origin.appendingPathComponent("settings")
                        let request = URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:12)
                        URLSession.shared.dataTask(with:request) { _,response,_ in
                            DispatchQueue.main.async {
                                guard !complete, !self.quitting else { return }
                                guard (response as? HTTPURLResponse)?.statusCode == 200 else { failed("无法载入工作台。"); return }
                                complete = true; self.switching = false; finish(!rollback)
                                self.web.load(request)
                            }
                        }.resume()
                    },onError:failed)
                }
            }
            restart(app,rollback:false)
        }
    }

    @objc private func visibilityRequested(_ notification:Notification){publishVisibility()}
    private func publishVisibility(){
        guard let main else {return}
        let full=main.styleMask.contains(.fullScreen) && main.isVisible && main.isOnActiveSpace && !NSApp.isHidden
        DistributedNotificationCenter.default().postNotificationName(ReaderChannel.visibility,object:String(getpid()),userInfo:["full":full],deliverImmediately:true)
    }
    func windowDidEnterFullScreen(_ notification:Notification){publishVisibility()}
    func windowDidExitFullScreen(_ notification:Notification){publishVisibility()}
    func windowDidChangeOcclusionState(_ notification:Notification){publishVisibility()}
    func applicationDidHide(_ notification:Notification){publishVisibility()}
    func applicationDidUnhide(_ notification:Notification){publishVisibility()}
    func applicationDidBecomeActive(_ notification:Notification){
        publishVisibility()
        if let url=web?.url,local(url),url.path=="/learn" {web.evaluateJavaScript("window.dispatchEvent(new Event('whyboard-activated'));void 0")}
    }
    private func window(title: String, width: CGFloat, height: CGFloat) -> (NSWindow, WKWebView) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.userContentController.add(self, name: "printPage")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "whyboardPreferences")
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
            file.addItem(withTitle: "用伴读打开 PDF…", action: #selector(readPDF), keyEquivalent: "o").target = self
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
    @objc private func reader() {
        launchReader { success in
            if !success { let alert = NSAlert(); alert.messageText = "未能打开桌面伴读"; alert.runModal() }
        }
    }
    private func launchReader(afterPermission: Bool = false, pdf: URL? = nil, _ done: @escaping (Bool) -> Void) {
        guard !quitting, !switching, !closingForUpdate else { done(false); return }
        if launchingReader, pdf == nil { readerLaunchCallbacks.append(done); return }
        // Never route a document or a termination request to a different installation.
        guard !launchingReader, !NSRunningApplication.runningApplications(withBundleIdentifier: readerID).contains(where: {
            !$0.isTerminated && $0.executableURL?.resolvingSymlinksInPath().path != readerExecutable.path
        }) else { done(false); return }
        readerLaunchCallbacks = [done]
        let options = NSWorkspace.OpenConfiguration()
        options.createsNewApplicationInstance = false
        if testing { options.arguments = ["--smoke-test"]; options.activates = false }
        if afterPermission { options.arguments = ["--after-screen-access"] }
        let opened: (NSRunningApplication?, Error?) -> Void = { app, error in
            DispatchQueue.main.async {
                let callbacks = self.readerLaunchCallbacks
                self.readerLaunchCallbacks = []
                let ours = app?.executableURL?.resolvingSymlinksInPath().path == self.readerExecutable.path
                if self.quitting { if ours { app?.terminate() }; return }
                let success = error == nil && ours && app?.isTerminated == false
                for callback in callbacks { callback(success) }
            }
        }
        if let pdf {
            NSWorkspace.shared.open([pdf], withApplicationAt: readerURL, configuration: options, completionHandler: opened)
        } else {
            NSWorkspace.shared.openApplication(at: readerURL, configuration: options, completionHandler: opened)
        }
    }
    @objc private func readerChanged(_ notice: Notification) {
        guard let app = notice.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.bundleIdentifier == readerID else { return }
        if notice.name == NSWorkspace.didTerminateApplicationNotification && runningReader == nil {
            readerPage = nil; session = nil
        }
        if web?.url?.path == "/settings" { web.evaluateJavaScript("window.dispatchEvent(new Event('whyboard-reader-change'));void 0") }
    }
    @objc private func readPDF() {
        guard !switching, !closingForUpdate else { return }
        let picker = NSOpenPanel()
        picker.allowedContentTypes = [.pdf]
        picker.beginSheetModal(for: main) { result in
            guard result == .OK, let url = picker.url, !self.quitting, !self.launchingReader else { return }
            self.launchReader(pdf:url) { opened in
                if !opened { let alert = NSAlert(); alert.messageText = "无法用当前伴读打开 PDF，请检查是否已打开其他版本的伴读。"; alert.runModal() }
            }
        }
    }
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
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        if message.name == "whyboardPreferences" {
            let origin = message.frameInfo.securityOrigin
            guard server.ready, message.webView === web, message.frameInfo.isMainFrame,
                  origin.protocol == "http", origin.host == server.origin.host, origin.port == server.origin.port,
                  let url = web.url, local(url), let command = message.body as? String else { reply(nil, "Unavailable"); return }
            if let theme = WorkspaceAppearance(command) {
                main.appearance = theme.style
                if !testing && UserDefaults.standard.string(forKey: WorkspaceAppearance.key) != command {
                    UserDefaults.standard.set(command, forKey: WorkspaceAppearance.key)
                    UserDefaults.standard.synchronize()
                    DistributedNotificationCenter.default().postNotificationName(WorkspaceAppearance.changed, object: nil, userInfo: nil, deliverImmediately: true)
                }
                reply(readerState, nil); return
            }
            guard url.path == "/settings" else { reply(nil, "Settings only"); return }
            if command.hasPrefix("bubble:") {
                guard let value = Int(command.dropFirst(7)), (0...100).contains(value) else { reply(nil, "Invalid transparency"); return }
                setBubbleTransparency(value)
                reply(readerState, nil); return
            }
            if command.hasPrefix("update:") {
                guard updates.command(String(command.dropFirst(7)),window:main) else { reply(nil,"Update unavailable"); return }
                reply(updates.state,nil); return
            }
            switch command {
            case "status": break
            case "startup:0", "startup:1": readerStartup = command == "startup:1"
            case "open":
                launchReader { ok in
                    if ok { reply(self.readerState, nil) } else { reply(nil, "Launch failed") }
                }
                return
            case "close":
                if let app = runningReader {
                    guard app.terminate() else { reply(nil, "Cannot quit"); return }
                    func finish(_ remaining: Int) {
                        if app.isTerminated { reply(self.readerState, nil) }
                        else if remaining == 0 { reply(nil, "Still running") }
                        else { DispatchQueue.main.asyncAfter(deadline: .now()+0.1) { finish(remaining-1) } }
                    }
                    finish(40); return
                }
            default: reply(nil, "Unknown setting"); return
            }
            reply(readerState, nil); return
        }
        guard message.name == "readerSession", message.frameInfo.isMainFrame, message.webView === readerPage,
              message.frameInfo.request.url == server.origin.appendingPathComponent("companion"),
              let endpoint = session else { reply(nil, "No active reader"); return }
        session = nil
        reply(endpoint, nil)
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
        guard let url = urls.first, local(url) else { return }
        if ["/library", "/map?view=review", "/settings"].contains(where: { url.absoluteString == server.origin.absoluteString + $0 }) {
            if server.ready { go(url) } else { pendingPage = url }
            return
        }
    }
    private func connectReader() {
        guard server.ready, session != nil else { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "readerSession")
        if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .throttle }
        let page = WKWebView(frame: NSRect(x: 0, y: 0, width: 620, height: 460), configuration: config)
        readerPage = page
        page.navigationDelegate = self
        page.load(URLRequest(url: server.origin.appendingPathComponent("companion")))
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if view === readerPage {
            decisionHandler(url == server.origin.appendingPathComponent("companion") && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
            return
        }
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
        #if COMPANION_TEST
        if testing, view.url?.path=="/learn" {
            testCompanion(main:view, origin:server.origin, pair:{ self.readerPage }, fail:fail)
        }
        #else
        if testing { smokeTest(view) }
        #endif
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
        if let service = NSRunningApplication(processIdentifier: server.processID), service.activationPolicy == .regular {
            fail("Local server registered as a Dock application"); return
        }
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
                if (document.querySelector('.wb-theme-control')) throw Error('Legacy theme control');
                const selected = document.querySelector('.wf-compact > button[aria-pressed=true]');
                if (!selected) throw Error('Missing learning mode');
                const palette = document.documentElement.dataset;
                const colours = new Set();
                const sample = document.createElement('span');
                sample.style.backgroundColor = 'var(--mode-selected)';
                document.body.append(sample);
                for (const id of ['light','sky','mint','pine','ember','newyear','rain','dark']) {
                    palette.theme = ['light','sky','mint','newyear'].includes(id) ? 'light' : 'dark';
                    palette.palette = id;
                    const colour = getComputedStyle(selected).backgroundColor;
                    if (colour !== getComputedStyle(sample).backgroundColor) throw Error('Wrong learning mode colour: ' + id);
                    colours.add(colour);
                }
                sample.remove();
                if (colours.size !== 8) throw Error('Learning modes share a hard-coded colour');
                const bridge = window.webkit.messageHandlers.whyboardPreferences;
                if (await bridge.postMessage('status').then(()=>true,()=>false)) throw Error('Wrong route accepted');
                localStorage.setItem('test', 'ok');
            }
            if (location.pathname === '/settings') {
                const bridge = window.webkit.messageHandlers.whyboardPreferences;
                const command = name => bridge.postMessage(name);
                const waitFor = async predicate => {
                    for (let n=0; n<160; n++) {
                        if (predicate()) return;
                        await new Promise(resolve=>setTimeout(resolve,50));
                    }
                    throw Error('Settings did not update: ' + predicate);
                };
                await waitFor(()=>document.querySelectorAll('[role=switch]:enabled').length===4);
                await waitFor(()=>document.querySelector('.wb-settings-form option[value=chatgpt]'));
                if (settings.basic?.site !== 'https://whyboard-api.3946156470.workers.dev' || settings.shared || !document.querySelector('.wb-settings-form option[value=basic]') || !document.querySelector('.wb-settings-form option[value=api]')) throw Error('Unexpected desktop model choices');
                const [motion,reader,startup,automatic] = document.querySelectorAll('[role=switch]');
                const slider = document.querySelector('#bubble-transparency');
                if (slider?.value !== (refreshed ? '73' : '50')) throw Error('Transparency not restored');
                const adjust = value => {
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,String(value));
                    slider.dispatchEvent(new Event('input',{bubbles:true}));
                };
                for (const value of [0,100,73]) {
                    adjust(value);
                    await waitFor(()=>document.querySelector('.wb-bubble-setting output').textContent===value+'%');
                    if ((await command('status')).bubbleTransparency !== value) throw Error('Transparency not saved');
                }
                for (const invalid of ['bubble:101','bubble:-1','bubble:x']) {
                    if (await command(invalid).then(()=>true,()=>false)) throw Error('Invalid transparency accepted');
                }
                if (refreshed) {
                    document.querySelector('.wb-bubble-control button').click();
                    await waitFor(()=>slider.value==='50');
                    if ((await command('status')).bubbleTransparency !== 50) throw Error('Transparency not reset');
                }
                if (automatic.checked || !(await command('update:status')).current || !document.querySelector('.wb-updates')?.innerText.includes('检查更新')) throw Error('Missing update controls');
                if (!document.querySelector('.wb-update-actions')?.innerText.includes('验证安装包和应用签名')) throw Error('Missing public update instructions');
                automatic.click(); await waitFor(()=>automatic.checked);
                if (!(await command('update:status')).automatic) throw Error('Automatic updates unavailable');
                automatic.click(); await waitFor(()=>!automatic.checked);
                if (document.querySelectorAll('[name=theme]').length !== 8) throw Error('Missing themes');
                document.querySelector('[value=rain]').click();
                await waitFor(()=>document.querySelector('.wb-rain .rain-lake'));
                if (document.documentElement.dataset.theme !== 'dark') throw Error('Rain palette');
                await command('appearance:rain:0');
                document.querySelector('[value=newyear]').click();
                if (!motion.checked) motion.click();
                await waitFor(()=>document.querySelector('.wb-newyear'));
                if (document.documentElement.dataset.palette !== 'newyear' || document.documentElement.dataset.motion !== 'paused') throw Error('Appearance controls');
                startup.click();
                await waitFor(()=>startup.checked && !startup.disabled);
                if (!(await command('status')).startup) throw Error('Startup preference');
                if (await command('appearance:invalid:1').then(()=>true,()=>false)) throw Error('Unknown palette accepted');
                if (!refreshed) {
                    document.querySelector('.wb-updates').scrollIntoView({block:'center'});
                    return 'PASS update controls and isolated preferences';
                }
                if (!(await command('status')).running) {
                    reader.click();
                    await waitFor(()=>reader.checked && !reader.disabled);
                    if (!(await command('status')).running) throw Error('Reader launch');
                    reader.click();
                    await waitFor(()=>!reader.checked && !reader.disabled);
                    const closed = await command('status');
                    if (closed.running || !closed.startup) throw Error('Reader switch');
                }
                startup.click();
                await waitFor(()=>!startup.checked && !startup.disabled);
                if (!(await command('status')).running) {
                    reader.click();
                    await waitFor(()=>reader.checked && !reader.disabled);
                }
            }
            if (localStorage.getItem('test') !== 'ok') throw Error('Storage unavailable');
            return document.title + ' (configured: ' + settings.configured + ')';
            """, arguments: ["refreshed":testRefreshed], in: nil, in: .page) { result in
            switch result {
            case .failure(let error): self.fail("\(path): \(error)")
            case .success(let title):
                print(path, title)
                if index + 1 < routes.count { self.go(self.server.origin.appendingPathComponent(routes[index + 1])) }
                else if !self.testRefreshed {
                    self.testRefreshed = true; self.testStartup = false
                    view.takeSnapshot(with:nil) { image,_ in
                        if let data = image?.tiffRepresentation, let png = NSBitmapImageRep(data:data)?.representation(using:.png,properties:[:]) {
                            try? png.write(to:Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("settings-test.png"))
                        }
                        var firstLaunch: pid_t?
                        self.launchReader { opened in
                            if opened { firstLaunch = self.runningReader?.processIdentifier }
                        }
                        self.launchReader { opened in
                            guard opened, let firstLaunch else { self.fail("Concurrent reader launches failed"); return }
                            func checkExit(_ retries:Int) {
                                if self.readerPage == nil && retries > 0 {
                                    DispatchQueue.main.asyncAfter(deadline:.now()+0.05) { checkExit(retries-1) }; return
                                }
                                guard self.runningReader != nil, self.readerPage != nil else { self.fail("Reader was not connected before update"); return }
                                self.prepareInstall(automatic:false) { reason in
                                    guard reason == nil, self.runningReader == nil, self.readerPage == nil else {
                                        self.fail(reason ?? "Reader remained open during update"); return
                                    }
                                    print("PASS confirmed update automatically closed the paired reader")
                                    self.refreshServer(Bundle.main.bundleURL) { ok in
                                        if !ok { self.fail("Hot refresh failed") } else { print("PASS hot service refresh") }
                                    }
                                }
                            }
                            self.launchReader { reopened in
                                guard reopened, self.readers.count == 1, self.runningReader?.processIdentifier == firstLaunch else {
                                    self.fail("Reopening created another reader"); return
                                }
                                print("PASS concurrent requests and reopening reuse the same reader process")
                                checkExit(100)
                            }
                        }
                    }
                } else { NSApp.terminate(nil) }
            }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting { return .terminateLater }
        quitting = true
        let active = readers
        guard !active.isEmpty || launchingReader else { return .terminateNow }
        if !testing {
            let request = UserDefaults.standard.persistentDomain(forName: "app.whyboard.reader")?[ReaderChannel.permissionRequest] as? [String: Any]
            if active.contains(where: { ReaderChannel.pendingPermission(request, pid: $0.processIdentifier) }) {
                UserDefaults.standard.set(Date(), forKey: ReaderChannel.resumeKey)
            }
        }
        for app in active { app.terminate() }
        // Finish quitting only after the old process has released its hotkeys.
        func finish(_ remaining: Int) {
            if !launchingReader && readers.isEmpty {
                if testing { print("PASS workbench quit closed its embedded reader") }
                sender.reply(toApplicationShouldTerminate: true)
            } else if remaining == 0 {
                if testing { fail("Reader did not exit with workbench"); return }
                quitting = false
                UserDefaults.standard.removeObject(forKey: ReaderChannel.resumeKey)
                sender.reply(toApplicationShouldTerminate: false)
                main.makeKeyAndOrderFront(nil)
                let alert = NSAlert(); alert.messageText = "伴读尚未退出"
                alert.informativeText = "请从菜单栏的书本图标退出伴读，再退出 Whyboard。"; alert.runModal()
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { finish(remaining - 1) }
            }
        }
        DispatchQueue.main.async { finish(100) }
        return .terminateLater
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { main.makeKeyAndOrderFront(nil); return true }
    func applicationWillTerminate(_ notification: Notification) { updates.quit(); channel.stop(); server.stop() }
}

let app = NSApplication.shared
let delegate = Workbench()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()

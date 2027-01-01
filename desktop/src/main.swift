import AppKit
import Carbon
import PDFKit
import ScreenCaptureKit

private let testing=CommandLine.arguments.contains("--smoke-test")

final class Reader:NSObject,NSApplicationDelegate,NSMenuDelegate {
    private lazy var inline=ReadingBar()
    private let link=LocalLink()
    private let updateChannel=ReaderChannel()
    private let store=LocalStore(directory:FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("Whyboard Reader"))
    private var status:NSStatusItem!
    private var keys=[EventHotKeyRef]()
    private var lastApp:NSRunningApplication?
    private var pdfReader:PDFReader?
    private var readingPDF=false
    private var pendingPDF:URL?
    private var connecting:UUID?
    private var requestedCapture=false
    private var permissionItem:NSMenuItem!
    private var captureAppName:String {workbench==nil ? "Whyboard 伴读" : "Whyboard"}
    private let workbench:URL? = {
        let parent=Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return Bundle(url:parent)?.bundleIdentifier=="app.whyboard.workbench" ? parent : nil
    }()
    private var port:Int {workbench != nil || UserDefaults.standard.integer(forKey:"port")==0 ? 3188 : UserDefaults.standard.integer(forKey:"port")}

    func application(_ application:NSApplication,open urls:[URL]) {
        guard let url=urls.first,url.isFileURL,url.pathExtension.lowercased()=="pdf" else {return}
        if status==nil {pendingPDF=url}else{openPDF(url)}
    }
    func applicationDidFinishLaunching(_ notification:Notification) {
        if !testing {installMenus()}
        if let workbench {
            let host=workbench.appendingPathComponent("Contents/MacOS/Whyboard")
            if !updateChannel.listenForUpdates(host:host,check:{ [weak self] automatic in
                guard let self else {return .unavailable}
                if self.inline.processing || self.link.hasPendingRequests {return .busy}
                if self.inline.hasUnsentContent {return .draft}
                if automatic && (self.pdfReader != nil || self.inline.reading) {return .reading}
                return .closing
            }) {NSLog("Whyboard: update channel unavailable")}
            DistributedNotificationCenter.default().addObserver(self,selector:#selector(applyAppearance),name:WorkspaceAppearance.changed,object:nil,suspensionBehavior:.deliverImmediately)
            DistributedNotificationCenter.default().addObserver(self,selector:#selector(applyBubbleTransparency),name:BubbleTransparency.changed,object:nil,suspensionBehavior:.deliverImmediately)
            DistributedNotificationCenter.default().addObserver(self,selector:#selector(workspaceChanged(_:)),name:ReaderChannel.visibility,object:nil,suspensionBehavior:.deliverImmediately)
            requestVisibility()
            applyAppearance()
            applyBubbleTransparency()
        }
        configureBar();connectEmbedded()
        guard !testing else {return}
        installKeys()
        if let pendingPDF {self.pendingPDF=nil;openPDF(pendingPDF)}else{inline.show()}
        if CommandLine.arguments.contains("--request-screen-access") {checkCapture()}
        if CommandLine.arguments.contains("--after-screen-access"),CGPreflightScreenCaptureAccess(){
            inline.message("已允许录屏。按回车提问，或按 ⌥⇧S 框选。")
        }
    }
    private func installMenus(){
        let menu=NSMenu(),edit=NSMenu()
        for (title,action,key) in [("撤销","undo:","z"),("重做","redo:","Z"),("剪切","cut:","x"),("拷贝","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {
            edit.addItem(withTitle:title,action:NSSelectorFromString(action),keyEquivalent:key)
        }
        let item=NSMenuItem();menu.addItem(item);item.submenu=edit;NSApp.mainMenu=menu
        status=NSStatusBar.system.statusItem(withLength:NSStatusItem.variableLength)
        status.button?.image=NSImage(systemSymbolName:"book",accessibilityDescription:"Whyboard 伴读")
        status.button?.toolTip="打开 Whyboard 伴读菜单"
        let controls=NSMenu()
        controls.delegate=self
        for (name,action) in [("展开或收起伴读　⌥⇧W",#selector(toggle)),("定位选中文字　⌥⇧Q",#selector(selectText)),("框选原文　⌥⇧S",#selector(selectArea)),("隐藏伴读",#selector(hide)),("断开连接",#selector(disconnect)),("退出伴读",#selector(quit))] {
            controls.addItem(withTitle:name,action:action,keyEquivalent:"").target=self
        }
        permissionItem=NSMenuItem(title:"屏幕录制权限…",action:#selector(checkCapture),keyEquivalent:"")
        permissionItem.target=self;controls.insertItem(permissionItem,at:3)
        status.menu=controls
    }
    func applicationWillTerminate(_ notification:Notification){updateChannel.stop()}
    func menuWillOpen(_ menu:NSMenu){
        let allowed=CGPreflightScreenCaptureAccess()
        permissionItem.title=allowed ? "屏幕录制：已允许" : "屏幕录制：未允许…"
        if allowed {inline.captureAccessReady()}
    }
    private func canCapture()->Bool {
        if CGPreflightScreenCaptureAccess() {
            UserDefaults.standard.removeObject(forKey:ReaderChannel.permissionRequest)
            return true
        }
        if workbench != nil {
            UserDefaults.standard.set(["pid":Int(getpid()),"date":Date()],forKey:ReaderChannel.permissionRequest)
        }
        guard !requestedCapture else {return false}
        requestedCapture=true
        return CGRequestScreenCaptureAccess() || CGPreflightScreenCaptureAccess()
    }
    @objc private func checkCapture(){
        let alreadyAsked=requestedCapture
        if canCapture() {
            inline.captureAccessReady();inline.show();inline.message("已允许录屏。按回车提问，或按 ⌥⇧S 框选。")
        }else{
            inline.requireCaptureAccess(for:captureAppName)
            if alreadyAsked {inline.openCaptureSettings()}
        }
    }
    // Notifications only invalidate the local preference. Never accept a command or data from the sender.
    @objc private func applyBubbleTransparency(){
        let saved=UserDefaults.standard.persistentDomain(forName:"app.whyboard.workbench")?[BubbleTransparency.key]
        inline.setBubbleTransparency(BubbleTransparency.read(saved))
    }
    @objc private func applyAppearance(){
        guard let saved=UserDefaults.standard.persistentDomain(forName:"app.whyboard.workbench")?[WorkspaceAppearance.key] as? String,
              let theme=WorkspaceAppearance(saved) else {return}
        NSApp.appearance=theme.style
        inline.apply(theme)
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {
        connectEmbedded()
        if !testing,!inline.picking {inline.show()}
        return true
    }
    private func installKeys(){
        var event=EventTypeSpec(eventClass:OSType(kEventClassKeyboard),eventKind:UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(),{ _,event,context in
            guard let context,let event else {return OSStatus(eventNotHandledErr)}
            let app=Unmanaged<Reader>.fromOpaque(context).takeUnretainedValue()
            var key=EventHotKeyID()
            GetEventParameter(event,EventParamName(kEventParamDirectObject),EventParamType(typeEventHotKeyID),nil,MemoryLayout<EventHotKeyID>.size,nil,&key)
            switch key.id {case 1:app.toggle();case 2:app.selectText();case 3:app.selectArea();default:break}
            return noErr
        },1,&event,Unmanaged.passUnretained(self).toOpaque(),nil)
        for (index,key) in [kVK_ANSI_W,kVK_ANSI_Q,kVK_ANSI_S].enumerated(){
            var result:EventHotKeyRef?
            RegisterEventHotKey(UInt32(key),UInt32(optionKey|shiftKey),EventHotKeyID(signature:0x57425244,id:UInt32(index+1)),GetApplicationEventTarget(),0,&result)
            if let result {keys.append(result)}
        }
    }
    @objc private func quit(){NSApp.terminate(nil)}
    @objc private func hide(){inline.hide()}
    private func requestVisibility(){
        guard workbench != nil else {return}
        DistributedNotificationCenter.default().postNotificationName(ReaderChannel.requestVisibility,object:nil,userInfo:nil,deliverImmediately:true)
    }
    @objc private func workspaceChanged(_ notice:Notification){
        guard let workbench,let value=notice.object as? String,let pid=pid_t(value),
              let host=NSRunningApplication(processIdentifier:pid),host.bundleURL?.standardizedFileURL==workbench.standardizedFileURL,
              let full=notice.userInfo?["full"] as? Bool else {return}
        inline.setWorkspaceHidden(full)
    }
    @objc private func toggle(){if inline.picking {inline.escape()}else{inline.toggleBubble()}}
    private var disconnected=false
    @objc private func disconnect(){disconnected=true;link.disconnect();inline.message("已断开。下次提问时可重新连接。")}
    private func foreground(){
        if let front=NSWorkspace.shared.frontmostApplication,front.processIdentifier != getpid(){lastApp=front;readingPDF=false}
    }
    private func configureBar(){
        if !testing {
            do {try store.pruneHistory()}catch{inline.message("无法整理本机历史，请检查记录文件。")}
        }
        inline.embedded=workbench != nil
        inline.selectRegion={ [weak self] in self?.selectArea() }
        inline.prepareScope={ [weak self] question,purpose in
            guard let self else {return}
            self.foreground()
            guard self.readingPDF,let reader=self.pdfReader,let page=reader.view.currentPage else {self.readDisplay(question,purpose:purpose);return}
            if reader.view.currentSelection?.string?.isEmpty==false {
                self.selectText();if self.inline.current != nil {purpose == .lesson ? self.inline.sendLesson() : self.inline.ask()};return
            }
            let visible=reader.view.convert(page.bounds(for:reader.view.displayBox),from:page).intersection(reader.view.visibleRect)
            self.scanPDF(reader,box:visible,on:reader.window.screen ?? self.inline.screen,question:question,purpose:purpose)
        }
        inline.samplePaper={ [weak self] scope,display,done in
            if scope.wholeScreen {
                guard CGPreflightScreenCaptureAccess(),let id=display.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? UInt32 else {done(nil);return}
                let frame=display.frame,visible=display.visibleFrame
                Task { @MainActor in
                    let sample=await Task.detached(priority:.userInitiated){ () -> Paper? in
                        guard #available(macOS 14.0,*),let image=try? await Reader.displayImage(id,frame:frame) else {return nil}
                        return Paper(image,in:frame,writingArea:visible)
                    }.value
                    done(sample)
                }
            }else if let self,self.readingPDF,let reader=self.pdfReader {
                let view=reader.view,visible=view.visibleRect
                let rect=reader.window.convertToScreen(view.convert(visible,to:nil))
                guard let bitmap=view.bitmapImageRepForCachingDisplay(in:visible) else {done(nil);return}
                view.cacheDisplay(in:visible,to:bitmap)
                done(bitmap.cgImage.flatMap{Paper($0,in:rect)})
            }else{Task { @MainActor in done(await Paper.nearby(scope,on:display)) }}
        }
        inline.cancelPairing={ [weak self] in self?.link.disconnect() }
        inline.send={ [weak self] request,reply in self?.link.send(request,reply:reply) }
        inline.recall={ [store] in try store.entries() }
        inline.save={ [weak self] info,done in
            do {try self?.store.record(info);done(true)}catch{done(false)}
        }
        inline.connect={ [weak self] in
            guard let self else {return}
            if self.workbench != nil {self.connectEmbedded(explicit:true);return}
            do {
                try self.link.begin(port:self.port){ [weak self] url in
                    guard let self,let url else {return}
                    self.inline.layer.orderOut(nil)
                    self.inline.message("配对码 \(url.absoluteString.suffix(6).uppercased()) · 在浏览器确认后请重新发送。Esc 取消",sticky:true)
                    NSWorkspace.shared.open(url)
                }
                self.inline.pairing=true
            }catch{self.inline.message("连接失败，请重试。")}
        }
        link.changed={ [weak self] connected in
            guard let self else {return}
            self.connecting=nil;self.inline.connected=connected
            if self.inline.pairing {
                self.inline.pairing=false
                if connected {
                    if self.readingPDF {self.pdfReader?.window.makeKeyAndOrderFront(nil)}else{self.lastApp?.activate(options:[])}
                    self.inline.show(on:self.inline.layer.screen)
                }else{self.inline.clear();self.inline.message("连接已断开，请重新发送。")}
            }
            if connected {self.inline.connectionReady()}
        }
        let center=NSWorkspace.shared.notificationCenter
        center.addObserver(self,selector:#selector(appLaunched),name:NSWorkspace.didLaunchApplicationNotification,object:nil)
        if workbench != nil {center.addObserver(self,selector:#selector(hostExited),name:NSWorkspace.didTerminateApplicationNotification,object:nil)}
        center.addObserver(self,selector:#selector(contextChanged),name:NSWorkspace.didActivateApplicationNotification,object:nil)
        center.addObserver(self,selector:#selector(contextChanged),name:NSWorkspace.activeSpaceDidChangeNotification,object:nil)
        NotificationCenter.default.addObserver(self,selector:#selector(contextChanged),name:NSApplication.didChangeScreenParametersNotification,object:nil)
    }
    @objc private func hostExited(_ notification:Notification){
        guard let workbench,let app=notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.bundleURL?.standardizedFileURL==workbench.standardizedFileURL else {return}
        // Also cover a host that crashed or was terminated by System Settings.
        if !NSRunningApplication.runningApplications(withBundleIdentifier:"app.whyboard.workbench").contains(where:{!$0.isTerminated && $0.bundleURL==workbench}) {quit()}
    }
    @objc private func appLaunched(_ notification:Notification){
        guard let app=notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,app.bundleIdentifier=="app.whyboard.workbench" else {return}
        DispatchQueue.main.asyncAfter(deadline:.now()+0.5){[weak self] in self?.connectEmbedded()}
    }
    private func connectEmbedded(explicit:Bool=false){
        guard let workbench,!inline.connected else {return}
        if explicit {disconnected=false;inline.message("正在连接 Whyboard，连接后请重新发送。")}
        guard !disconnected,connecting==nil else {return}
        let executable=workbench.appendingPathComponent("Contents/MacOS/Whyboard")
        guard let host=NSRunningApplication.runningApplications(withBundleIdentifier:"app.whyboard.workbench").first(where:{$0.executableURL?.path==executable.path}) else {
            if explicit {inline.message("请先打开桌面上的 Whyboard，再重新发送。",sticky:true)}
            return
        }
        let attempt=UUID()
        let failed:()->Void = { [weak self] in
            guard let self,self.connecting==attempt else {return}
            self.link.disconnect()
            if explicit || self.inline.current != nil {self.inline.message("未连接到 Whyboard，请打开工作台后重试。")}
        }
        do {
            try link.begin(port:port){ [weak self] url in
                guard let self,self.connecting==attempt else {return}
                guard let fragment=url?.fragment else {failed();return}
                DispatchQueue.global(qos:.userInitiated).async {
                    if !ReaderChannel.deliver(fragment,to:host,executable:executable) {DispatchQueue.main.async {failed()}}
                }
            }
            connecting=attempt
            DispatchQueue.main.asyncAfter(deadline:.now()+12,execute:failed)
        }catch{connecting=attempt;failed()}
    }
    @objc private func contextChanged(_ notification:Notification){
        if notification.name==NSWorkspace.activeSpaceDidChangeNotification || notification.name==NSApplication.didChangeScreenParametersNotification {inline.displayChanged()}
        if notification.name==NSWorkspace.activeSpaceDidChangeNotification {requestVisibility()}
        if inline.permissionIssue && CGPreflightScreenCaptureAccess(){inline.captureAccessReady()}
        if notification.name==NSApplication.didChangeScreenParametersNotification,
           let display=inline.layer.screen,display.frame==inline.layer.frame,display.visibleFrame==inline.canvas.displayBounds {return}
        if inline.pairing && notification.name != NSApplication.didChangeScreenParametersNotification {return}
        if let app=notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication {
            if app.processIdentifier==getpid() || (!readingPDF && app.processIdentifier==lastApp?.processIdentifier) {return}
        }
        inline.moved()
    }
    @objc private func selectText(){
        guard !inline.workspaceHidden,!inline.picking,!inline.processing,!inline.quoteFocusedAnswer() else {return}
        foreground();inline.clear()
        if readingPDF,let reader=pdfReader,let selection=reader.view.currentSelection,let first=selection.pages.first,let source=reader.source,let pdf=reader.view.document {
            let lines=selection.selectionsByLine().compactMap { part -> Source.Line? in
                guard let page=part.pages.first,let text=part.string?.trimmingCharacters(in:.whitespacesAndNewlines),!text.isEmpty else {return nil}
                let area=reader.view.convert(part.bounds(for:page),from:page).intersection(reader.view.visibleRect)
                guard !area.isEmpty else {return nil}
                return Source.Line(text:text,rect:reader.window.convertToScreen(reader.view.convert(area,to:nil)))
            }
            if !lines.isEmpty {inline.select(ReadingScope(source:source,location:"第 \(pdf.index(for:first)+1) 页",lines:lines),on:reader.window.screen ?? inline.screen);return}
        }else if !readingPDF,let app=lastApp {
            var area=CGRect.zero
            if let (source,text)=Source.read(app,selection:true,bounds:{area=$0}),!text.isEmpty,!area.isEmpty,!source.key.contains("/companion#port="),let display=NSScreen.screens.first(where:{$0.frame.intersects(area)}) {
                inline.select(ReadingScope(source:source,location:source.info["loc"] as? String ?? "",lines:[.init(text:text,rect:area)]),on:display);return
            }
        }
        inline.show();inline.message("无法定位选文。按 ⌥⇧S 框选原文。")
    }
    @available(macOS 14.0,*)
    private nonisolated static func displayImage(_ id:UInt32,frame:CGRect) async throws -> CGImage? {
        let content=try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
        guard let screen=content.displays.first(where:{$0.displayID==id}) else {return nil}
        let excluded=content.applications.filter{$0.processID==getpid() || $0.bundleIdentifier=="com.apple.notificationcenterui"}
        let filter=SCContentFilter(display:screen,excludingApplications:excluded,exceptingWindows:[])
        let config=SCStreamConfiguration();config.showsCursor=false
        config.width=Int(frame.width*2);config.height=Int(frame.height*2)
        return try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config)
    }
    private func readDisplay(_ question:String,purpose:ReadingBar.Purpose){
        guard canCapture() else {inline.requireCaptureAccess(for:captureAppName);return}
        let display=inline.bar.screen ?? inline.screen
        let frame=display.frame,visible=display.visibleFrame
        guard let id=display.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? UInt32 else {inline.message("没有找到当前屏幕。请重新发送。");return}
        let panel=CGWindowID(inline.bar.windowNumber)
        inline.readForQuestion(question,on:display,purpose:purpose){
            let image:CGImage
            if #available(macOS 14.0,*) {
                guard let shot=try await Reader.displayImage(id,frame:frame) else {return nil}
                image=shot
            }else{
                guard let shot=CGWindowListCreateImage(CGDisplayBounds(id),.optionOnScreenBelowWindow,panel,[.bestResolution]) else {return nil}
                image=shot
            }
            let rows=try Source.lines(image,in:frame)
            let scope=ReadingScope.screenText(rows,question:question,in:frame)
            return (scope,Paper(image,in:frame,writingArea:visible))
        }
    }
    @objc private func selectArea(){
        guard !inline.workspaceHidden else {return}
        foreground()
        let pdf=readingPDF ? pdfReader : nil
        let display=inline.screen
        inline.choose(on:display){ [weak self] rect in
            guard let self,let rect else {return}
            let ownPanel=self.inline.bar.isVisible && self.inline.bar.frame.contains(rect)
            let includesReader=self.inline.intersectsReader(rect)
            if let pdf,pdf.window.screen==display,!includesReader {
                self.scanPDF(pdf,box:pdf.view.convert(pdf.window.convertFromScreen(rect),from:nil),on:display,explicit:true)
            }else{
                guard ownPanel || self.canCapture() else {self.inline.requireCaptureAccess(for:self.captureAppName);return}
                let source=includesReader ? Source(title:ownPanel ? "伴读回答" : "屏幕摘录",url:nil) :
                    self.lastApp.flatMap{Source.read($0,selection:false)?.0}.flatMap{$0.key.contains("/companion#port=") ? nil : $0} ?? Source(title:"屏幕摘录",url:nil)
                let capture=Source.flipScreenRect(rect)
                self.inline.scan(on:display,anchored:!includesReader){
                    let image:CGImage
                    if ownPanel {
                        guard let shot=try await self.inline.panelImage(in:rect) else {return nil}
                        image=shot
                    }else if #available(macOS 15.2,*) {
                        guard let shot=try? await SCScreenshotManager.captureImage(in:capture) else {return nil}
                        image=shot
                    }else{
                        guard let data=try? Source.screenshotData(region:capture),let decoder=CGImageSourceCreateWithData(data as CFData,nil),let shot=CGImageSourceCreateImageAtIndex(decoder,0,nil) else {return nil}
                        image=shot
                    }
                    return ReadingScope(source:source,location:source.info["loc"] as? String ?? "",lines:(try? Source.lines(image,in:rect)) ?? [],crop:ReadingCrop(image,in:rect),fromReader:includesReader)
                }
            }
        }
    }
    private func scanPDF(_ pdf:PDFReader,box:CGRect,on display:NSScreen,explicit:Bool=false,question:String?=nil,purpose:ReadingBar.Purpose = .question){
        let text=PDFExcerpt.textScope(box,in:pdf.view)
        if let text,let question {inline.readForQuestion(question,on:display,purpose:purpose){(text,nil)};return}
        guard !box.isEmpty,let excerpt=PDFExcerpt.region(box,in:pdf.view),let image=excerpt.image,let crop=excerpt.cropInView else {
            if let text {inline.select(text,on:display);return}
            inline.show();inline.message("请在 PDF 单页内框选。");return
        }
        let area=pdf.window.convertToScreen(pdf.view.convert(crop,to:nil))
        if let question {
            inline.readForQuestion(question,on:display,purpose:purpose){
                let lines=try Source.lines(image,in:area)
                return (ReadingScope(source:excerpt.source,location:"第 \(excerpt.page) 页",lines:lines),Paper(image,in:area))
            };return
        }
        inline.scan(on:display){
            let lines=text?.lines ?? (try? Source.lines(image,in:area)) ?? []
            return ReadingScope(source:excerpt.source,location:"第 \(excerpt.page) 页",lines:lines,crop:explicit ? ReadingCrop(image,in:area) : nil)
        }
    }
    private func openPDF(_ url:URL){
        inline.clear()
        guard let pdf=PDFDocument(url:url),!pdf.isLocked,pdf.pageCount>0 else {inline.show();inline.message("无法打开 PDF，请检查文件是否加密或损坏。");return}
        if pdfReader==nil {
            let frame=inline.screen.visibleFrame
            let reader=PDFReader(frame:NSRect(x:frame.minX+12,y:frame.minY+12,width:frame.width-24,height:frame.height-128))
            reader.onFocus={ [weak self] _ in self?.readingPDF=true }
            reader.onLayoutChange={ [weak self] in if self?.readingPDF==true {self?.inline.checkMovement()} }
            reader.onClose={ [weak self] in self?.inline.clear();self?.readingPDF=false;self?.pdfReader=nil }
            pdfReader=reader
        }
        readingPDF=true;pdfReader?.open(pdf);inline.show(on:pdfReader?.window.screen,focus:false)
    }
}

if CommandLine.arguments.contains("--check-access") {
    print("Reader: accessibility=\(AXIsProcessTrusted()) screenCapture=\(CGPreflightScreenCaptureAccess())")
    exit(0)
}
// Launch Services can race a second launch or a separate copy of the app.
// Acquire before registering windows, shortcuts or a session. Keep the same
// inode across launches: the kernel releases the lock even after a crash.
private let lockRoot = testing ? FileManager.default.temporaryDirectory : try FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
private let lockFile = lockRoot.appendingPathComponent("app.whyboard.reader.lock")
private let readerLock = open(lockFile.path,O_CREAT|O_RDWR|O_EXLOCK|O_NONBLOCK|O_CLOEXEC|O_NOFOLLOW,0o600)
if readerLock<0 {
    if errno==EWOULDBLOCK {exit(0)}
    NSLog("Whyboard: could not acquire reader lock");exit(1)
}
let app=NSApplication.shared
let reader=Reader()
app.delegate=reader
app.setActivationPolicy(.accessory)
app.run()

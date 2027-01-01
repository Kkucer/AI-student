import AppKit
import UniformTypeIdentifiers

final class Updates {
    private let defaults: UserDefaults?
    private let worker = DispatchQueue(label:"app.whyboard.updates",qos:.utility)
    private var timer: Timer?
    private var busy = false, failed = false, automatic = false, autoApply = false
    private var checked: Double = 0
    private var message = "", latest = ""
    private var staged: UpdatePackage?
    private var feed: DeltaIndex?
    private(set) var active: UpdatePackage?
    var changed: () -> Void = {}
    var canInstall: () -> Bool = { false }
    var prepareInstall: (Bool, @escaping (String?) -> Void) -> Void = { _,finish in finish("工作台尚未就绪。") }
    var activate: (URL, @escaping (Bool) -> Void) -> Void = { _,finish in finish(false) }
    private var current: String { active?.version ?? UpdatePackage.installed }
    var state: [String:Any] {
        ["current":current,"checked":checked,"automatic":automatic,"latest":latest,"message":message,
         "error":failed,"ready":staged != nil,"hot":staged?.hot == true,"busy":busy,"autoApply":autoApply]
    }

    init(testing: Bool) {
        defaults = testing ? nil : .standard
        automatic = defaults?.bool(forKey:"automaticUpdates") ?? false
        checked = defaults?.double(forKey:"lastUpdateCheck") ?? 0
    }
    private func report(_ text:String, working:Bool = false, error:Bool = false) {
        message = text; busy = working; failed = error; changed()
    }
    private func background<T>(_ work:@escaping () throws -> T, done:@escaping (T)->Void) {
        worker.async {
            let result = Result { try work() }
            DispatchQueue.main.async {
                switch result {
                case .success(let value): done(value)
                case .failure(let error): self.report(error.localizedDescription,error:true)
                }
            }
        }
    }
    func start(_ ready:@escaping (URL)->Void) {
        guard let defaults else { ready(Bundle.main.bundleURL); return }
        timer = Timer.scheduledTimer(withTimeInterval:3600,repeats:true) { [weak self] _ in self?.tick() }
        func saved(_ key:String) -> URL? {
            guard let id = defaults.string(forKey:key), UUID(uuidString:id) != nil else { return nil }
            return UpdatePackage.storage.appendingPathComponent(id+"/Whyboard.app")
        }
        let app = saved("hotUpdate"), pending = saved("pendingUpdate")
        guard app != nil || pending != nil else { ready(Bundle.main.bundleURL); tick(); return }
        worker.async {
            let saved = app.flatMap { try? UpdatePackage.verify($0,current:UpdatePackage.installed) }
            let active = saved?.hot == true ? saved : nil
            let staged = pending.flatMap { try? UpdatePackage.verify($0,current:active?.version ?? UpdatePackage.installed) }
            DispatchQueue.main.async {
                self.active = active
                if active == nil { defaults.removeObject(forKey:"hotUpdate") }
                if let staged { self.accept(staged,auto:defaults.bool(forKey:"autoApplyUpdate")) }
                else { defaults.removeObject(forKey:"pendingUpdate") }
                ready(self.active?.app ?? Bundle.main.bundleURL); self.tick()
            }
        }
    }
    func resetHot() {
        defaults?.removeObject(forKey:"hotUpdate"); active = nil
        report("新版工作台启动失败，已恢复内置版本。",error:true)
    }
    private func tick() {
        guard automatic, !busy, Date().timeIntervalSince1970 - checked >= 86400 else { return }
        check(auto:true)
    }
    func command(_ name:String, window:NSWindow) -> Bool {
        if name == "status" { return true }
        if name == "on" || name == "off" {
            automatic = name == "on"; defaults?.set(automatic,forKey:"automaticUpdates")
            if !automatic { autoApply = false; defaults?.removeObject(forKey:"autoApplyUpdate") }
            changed()
            if defaults != nil { tick() }
            return true
        }
        guard !busy, defaults != nil else { return false }
        switch name {
        case "check": check(auto:false)
        case "download" where !latest.isEmpty && staged == nil: download(auto:false)
        case "local":
            let picker = NSOpenPanel()
            picker.allowedContentTypes = [.diskImage]; picker.prompt = "验证安装包"
            let version = current
            busy = true; changed()
            picker.beginSheetModal(for:window) { result in
                guard result == .OK, let image = picker.url else { self.busy = false; self.changed(); return }
                self.report("正在验证安装包和签名…",working:true)
                self.background({ try UpdatePackage.stage(image,current:version) }) { self.accept($0,auto:false) }
            }
        case "install", "idle":
            let idle = name == "idle"
            guard let package = staged, !idle || (automatic && autoApply && package.hot) else { return false }
            guard canInstall() else {
                if !idle { report("工作台正在切换，请稍后在设置页重试。") }
                return true
            }
            if idle { install(package,auto:true); return true }
            let alert = NSAlert()
            alert.messageText = "更新到 Whyboard \(package.version)？"
            alert.informativeText = "安装时会自动退出伴读，关闭伴读中的 PDF。" + (package.hot ? "工作台会刷新当前页面。" : "应用会退出并重新打开。")
            alert.addButton(withTitle:package.hot ? "立即热更新" : "安装并重启"); alert.addButton(withTitle:"取消")
            busy = true; changed()
            alert.beginSheetModal(for:window) { response in
                if response == .alertFirstButtonReturn { self.install(package,auto:false) }
                else { self.busy = false; self.changed() }
            }
        default: return false
        }
        return true
    }
    private func check(auto:Bool) {
        report("正在检查 GitHub 上的新版本…",working:true)
        let from = current
        background({ () -> (String,DeltaIndex?) in
            let version = try UpdatePackage.check()
            return (version, UpdatePackage.newer(version,than:from) ? try? UpdatePackage.index(version) : nil)
        }) { version, index in
            self.feed = index
            self.checked = Date().timeIntervalSince1970
            self.defaults?.set(self.checked,forKey:"lastUpdateCheck")
            if let package = self.staged, !UpdatePackage.newer(version,than:package.version) {
                self.report("\(package.version) 已通过签名验证，可以安装。"); return
            }
            guard UpdatePackage.newer(version,than:self.current) else {
                self.latest = ""; self.report("已是最新版本。"); return
            }
            self.discardStaged(); self.latest = version
            if auto && self.automatic { self.download(auto:true) }
            else {
                let size = index.map { feed in
                    feed.patch(from:from).map { "增量包 \($0.asset.size)（完整包 \(feed.full.size)）" } ?? "完整包 \(feed.full.size)"
                }
                self.report("发现新版本 \(version)。" + (size ?? ""))
            }
        }
    }
    private func download(auto:Bool) {
        let version = latest, from = current, base = active?.app, index = feed
        report("正在下载并验证 \(version)…",working:true)
        background({
            try UpdatePackage.download(version,current:from,active:base,index:index,progress:{ text in
                DispatchQueue.main.async { self.report(text,working:true) }
            })
        }) { self.accept($0,auto:auto) }
    }
    private func discardStaged() {
        defaults?.removeObject(forKey:"pendingUpdate")
        if let dir = staged?.app.deletingLastPathComponent() { worker.async { try? FileManager.default.removeItem(at:dir) } }
        staged = nil; autoApply = false
    }
    private func accept(_ package:UpdatePackage, auto:Bool) {
        discardStaged(); latest = package.version; staged = package
        autoApply = auto && automatic && package.hot
        defaults?.set(package.app.deletingLastPathComponent().lastPathComponent,forKey:"pendingUpdate")
        defaults?.set(autoApply,forKey:"autoApplyUpdate")
        report("\(latest) 已通过签名验证。" + (package.hot ? "可直接刷新工作台。" : "安装需要重启。"))
    }
    private func install(_ package:UpdatePackage, auto:Bool) {
        let version = current
        report("正在准备更新…",working:true)
        background({ () -> URL? in
            _ = try UpdatePackage.verify(package.app,current:version,expected:package.version)
            return package.hot ? nil : try package.prepareReplacement()
        }) { copy in
            func deferInstall(_ reason:String) {
                if let copy { self.worker.async { try? FileManager.default.removeItem(at:copy.deletingLastPathComponent()) } }
                self.report(reason)
            }
            let paused = "更新已就绪，可稍后在设置中安装。"
            guard self.canInstall(), !auto || self.automatic else { deferInstall(paused); return }
            self.prepareInstall(auto) { reason in
                if let reason { deferInstall(reason); return }
                guard self.canInstall(), !auto || self.automatic else { deferInstall(paused); return }
                if let copy { self.restart(copy); return }
                self.autoApply = false
                self.activate(package.app) { ok in
                    guard ok else { self.report("更新未生效，仍使用原版本。请保存设置后重试。",error:true); return }
                    self.defaults?.set(package.app.deletingLastPathComponent().lastPathComponent,forKey:"hotUpdate")
                    self.defaults?.removeObject(forKey:"pendingUpdate")
                    let previous = self.active
                    self.active = package; self.staged = nil; self.latest = ""
                    if let previous { self.worker.async { try? FileManager.default.removeItem(at:previous.app.deletingLastPathComponent()) } }
                    self.report("已热更新到 \(package.version)。")
                }
            }
        }
    }
    private func restart(_ copy:URL) {
        let host = Bundle.main.bundleURL
        do {
            try UpdatePackage.swap(copy,host:host)
            let launch = Process()
            launch.executableURL = URL(fileURLWithPath:"/bin/sh")
            launch.arguments = ["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open -n \"$2\"", "Whyboard",String(getpid()),host.path]
            do { try launch.run() }
            catch { try UpdatePackage.swap(copy,host:host); throw error }
            defaults?.removeObject(forKey:"hotUpdate")
            discardStaged()
            NSApp.terminate(nil)
        } catch { report(error.localizedDescription,error:true) }
    }
    func quit() { timer?.invalidate() }
}

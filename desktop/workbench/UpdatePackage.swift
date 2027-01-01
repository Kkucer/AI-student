import Foundation

struct UpdateFailure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

struct UpdatePackage {
    private static let api = "https://api.github.com/repos/Kkucer/AI-student"
    private static let releases = "https://github.com/Kkucer/AI-student/releases"
    private static let raw = "https://raw.githubusercontent.com/Kkucer/AI-student"
    private static let maxImageBytes = 100 * 1024 * 1024
    #if arch(arm64)
    static let architecture = "arm64"
    #else
    static let architecture = "x86_64"
    #endif
    static let prefix = "macos-\(architecture)-"
    static let storage = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Whyboard/Updates")
    static let installed = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    let version: String
    let app: URL
    let hot: Bool

    static func valid(_ version: String) -> Bool {
        version.wholeMatch(of: #/(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})/#) != nil
    }
    static func newer(_ version: String, than current: String) -> Bool {
        valid(version) && version.compare(current, options: .numeric) == .orderedDescending
    }
    static func latest(_ refs: [String]) throws -> String {
        let start = "refs/heads/" + prefix
        let versions = refs.compactMap { ref -> String? in
            guard ref.hasPrefix(start) else { return nil }
            let version = String(ref.dropFirst(start.count))
            return valid(version) ? version : nil
        }
        guard let result = versions.max(by: { newer($1, than: $0) }) else { throw UpdateFailure("GitHub 暂无适用于此 Mac 的安装包。") }
        return result
    }

    // Use only fixed executables and arguments, never a command supplied by the page or feed.
    @discardableResult private static func run(_ path: String, _ args: [String], _ failure: String,
                                               timeout: Double = 45,
                                               receive: ((FileHandle) throws -> Void)? = nil) throws -> String {
        let task = Process(), pipe = Pipe()
        task.executableURL = URL(fileURLWithPath: path)
        task.arguments = args
        task.currentDirectoryURL = FileManager.default.temporaryDirectory
        task.environment = ["HOME":NSHomeDirectory(), "PATH":"/usr/bin:/bin:/usr/sbin:/sbin"]
        task.standardInput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        task.standardOutput = pipe
        try task.run()
        let limit = DispatchWorkItem { if task.isRunning { task.terminate() } }
        DispatchQueue.global().asyncAfter(deadline:.now()+timeout,execute:limit)
        defer { limit.cancel() }
        let data: Data
        if let receive {
            do { try receive(pipe.fileHandleForReading) }
            catch { try? pipe.fileHandleForReading.close(); if task.isRunning { task.terminate() }; throw error }
            data = Data()
        } else { data = pipe.fileHandleForReading.readDataToEndOfFile() }
        task.waitUntilExit()
        if path == "/usr/bin/curl" && task.terminationStatus == 28 { throw URLError(.timedOut) }
        guard task.terminationStatus == 0 else { throw UpdateFailure(failure) }
        return String(decoding:data, as:UTF8.self)
    }
    typealias Request = (String, Int, @escaping (Int)->Void) throws -> Data
    private static func request(_ url:String, limit:Int, progress:@escaping (Int)->Void) throws -> Data {
        var data = Data()
        let timeout = url.contains(".dmg") || url.contains(".delta") ? 600 : 8
        var args = ["-q","-fsSL","--proto","=https","--proto-redir","=https","--max-redirs","5",
                    "--connect-timeout","5","--max-time",String(timeout),"--speed-limit","1","--speed-time","15",
                    "--max-filesize",String(limit),"-H","Cache-Control: no-cache"]
        if url.hasPrefix(api+"/contents/") { args += ["-H","Accept: application/vnd.github.raw+json"] }
        try run("/usr/bin/curl",args+[url],"无法连接 GitHub。",timeout:Double(timeout+5)) { pipe in
            while let block = try pipe.read(upToCount:65536), !block.isEmpty {
                guard block.count <= limit-data.count else { throw URLError(.dataLengthExceedsMaximum) }
                data.append(block); progress(data.count)
            }
        }
        return data
    }

    // Each HTTPS attempt owns its buffer, so interrupted downloads cannot
    // contaminate a later one. Validation failures take priority over timeouts.
    private static func retry<T>(_ urls:[String], action:String, limit:Int, using read:Request,
                                 progress:@escaping (Int)->Void = {_ in}, decode:(Data)throws->T) throws -> T {
        var timedOut = false, invalidResponse: Error?
        for (attempt,url) in urls.enumerated() {
            if attempt > 0 { progress(0) }
            let bytes: Data
            do { bytes = try read(url,limit,progress) }
            catch {
                if (error as? URLError)?.code == .timedOut { timedOut = true }
                continue
            }
            do {
                guard !bytes.isEmpty, bytes.count <= limit else { throw URLError(.badServerResponse) }
                return try decode(bytes)
            } catch { invalidResponse = error }
        }
        if let failure = invalidResponse as? UpdateFailure { throw failure }
        let reason = invalidResponse != nil ? "返回的数据无效" : timedOut ? "连接超时" : "无法连接 GitHub"
        throw UpdateFailure("\(action)失败：\(reason)。请稍后重试，或选择本地安装包。")
    }

    // Only accept the single checksum line emitted by package.sh for this Mac.
    private static func checksum(_ data:Data) throws -> (version:String,digest:String) {
        let line = String(decoding:data,as:UTF8.self)
        guard let match = line.wholeMatch(of:#/([0-9a-f]{64})  Whyboard-([0-9.]+)-([a-z0-9_]+)\.dmg\n?/#),
              match.3 == architecture, valid(String(match.2)) else { throw UpdateFailure("安装包校验清单无效，请稍后重试。") }
        return (String(match.2),String(match.1))
    }
    static func check(using read:Request = request) throws -> String {
        struct Ref: Decodable { let ref:String }
        let refs = api+"/git/matching-refs/heads/"+prefix
        let fallback = releases+"/latest/download/SHA256SUMS"
        return try retry([refs,fallback,refs],action:"检查更新",limit:512*1024,using:read) { data in
            if let list = try? JSONDecoder().decode([Ref].self,from:data) { return try latest(list.map(\.ref)) }
            guard let release = try? checksum(data) else { throw URLError(.cannotParseResponse) }
            return release.version
        }
    }
    static func index(_ version:String, using read:Request = request) throws -> DeltaIndex {
        guard valid(version) else { throw Delta.invalid }
        let branch = "delta-\(architecture)-\(version)"
        let primary = raw+"/\(branch)/index.json"
        let alternate = api+"/contents/index.json?ref=\(branch)"
        return try retry([primary,alternate,primary],action:"获取更新清单",limit:32768,using:read) { data in
            try DeltaIndex.decode(data,version:version)
        }
    }
    static func fetch(_ version:String, _ name:String, limit:Int, progress:@escaping (Int)->Void = {_ in},
                      using read:Request = request) throws -> Data {
        let full = name == "Whyboard-\(version)-\(architecture).dmg" || name == "SHA256SUMS"
        let patch = name.wholeMatch(of:#/from-([0-9.]+)\.delta/#)
        guard valid(version), (1...maxImageBytes).contains(limit),
              full || patch.map({ valid(String($0.1)) }) == true else { throw UpdateFailure("更新文件名或大小无效。") }
        let branch = (full ? prefix : "delta-\(architecture)-") + version
        let primary = raw+"/\(branch)/\(name)"
        let alternate = api+"/contents/\(name)?ref=\(branch)"
        let third = full ? releases+"/download/v\(version)/\(name)" : primary
        return try retry([primary,alternate,third],action:"下载更新",limit:limit,using:read,progress:progress) { data in
            if name == "SHA256SUMS" {
                guard try checksum(data).version == version else { throw UpdateFailure("安装包版本与校验清单不符。") }
            } else if data.count != limit && limit != maxImageBytes {
                throw UpdateFailure("下载的更新文件不完整，请重试。")
            }
            return data
        }
    }

    typealias Transfer = (String, String, Int, @escaping (Int)->Void) throws -> Data
    static func download(_ version: String, current: String, host: URL = Bundle.main.bundleURL,
                         active: URL? = nil, index: DeltaIndex? = nil,
                         transfer: Transfer = { try fetch($0,$1,limit:$2,progress:$3) },
                         progress: @escaping (String)->Void = {_ in}) throws -> UpdatePackage {
        guard newer(version, than:current) else { throw UpdateFailure("版本号无效。") }
        func load(_ asset:DeltaIndex.Asset, _ file:String, _ label:String) throws -> Data {
            var last = -1
            let data = try transfer(version,file,asset.bytes) { received in
                if received == 0 { last = -1; progress("正在切换下载地址并重试…"); return }
                let percent = received*100/asset.bytes
                if percent != last {
                    last = percent
                    progress(String(format:"%@ · %.2f / %@（%d%%）",label,Double(received)/1e6,asset.size,percent))
                }
            }
            guard data.count == asset.bytes, Delta.digest(data) == asset.sha256 else { throw UpdateFailure("更新文件校验失败，已停止安装。请重新下载。") }
            return data
        }
        let feed = index
        var fallback = false
        if let feed, feed.version == version, let patch = feed.patch(from:current) {
            do {
                progress("正在下载增量包 · \(patch.asset.size)")
                let data = try load(patch.asset,"from-\(current).delta","下载增量包")
                progress("正在复用本机文件，重建并验证 \(version)…")
                return try Delta.rebuild(data,patch:patch,base:active ?? host,host:host,current:current,version:version)
            } catch { fallback = true }
        }
        let fm = FileManager.default, dir = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer { try? fm.removeItem(at:dir) }
        let name = "Whyboard-\(version)-\(architecture).dmg", image = dir.appendingPathComponent(name)
        let label = fallback ? "增量更新失败，正在下载完整包" : "正在下载完整包"
        let data: Data
        if let feed, feed.version == version, feed.full.valid {
            progress("\(label) · \(feed.full.size)")
            data = try load(feed.full,name,label)
        } else {
            progress("正在获取完整安装包校验清单…")
            let expected = try checksum(transfer(version,"SHA256SUMS",512,{_ in}))
            guard expected.version == version else { throw UpdateFailure("安装包版本与校验清单不符。") }
            progress(label)
            var last = -1
            data = try transfer(version,name,maxImageBytes) { received in
                if received == 0 { last = -1; progress("正在切换下载地址并重试…"); return }
                guard received/500_000 != last else { return }
                last = received/500_000
                progress(String(format:"%@ · %.2f MB",label,Double(received)/1e6))
            }
            guard data.count <= maxImageBytes, Delta.digest(data) == expected.digest else {
                throw UpdateFailure("完整安装包校验失败，已停止安装。请重新下载。")
            }
        }
        progress("正在验证完整安装包和签名…")
        try data.write(to:image,options:.withoutOverwriting)
        return try stage(image,current:current,expected:version,host:host)
    }

    static func verify(_ app: URL, current: String, expected: String? = nil, host: URL = Bundle.main.bundleURL) throws -> UpdatePackage {
        let invalid = "安装包签名或应用标识与当前版本不符，已停止更新。"
        let fm = FileManager.default
        guard app.resolvingSymlinksInPath().standardizedFileURL.path == app.standardizedFileURL.path else { throw UpdateFailure(invalid) }
        for (suffix,id) in [("","workbench"),("/Contents/Helpers/Whyboard 伴读.app","reader")] {
            let identity = try run("/usr/bin/codesign",["-d","-r-",host.path+suffix],invalid).trimmingCharacters(in:.whitespacesAndNewlines)
            let start = "designated => identifier \"app.whyboard.\(id)\" and certificate leaf = H\""
            guard identity.hasPrefix(start), identity.dropFirst(start.count).wholeMatch(of: #/[a-fA-F0-9]{40}"/#) != nil else { throw UpdateFailure(invalid) }
            let requirement = String(identity.dropFirst("designated => ".count))
            try run("/usr/bin/codesign",["--verify","--deep","--strict","-R","="+requirement,app.path+suffix],invalid)
        }
        func info(_ url: URL) throws -> [String:Any] {
            let data = try Data(contentsOf:url.appendingPathComponent("Contents/Info.plist"))
            return try PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any] ?? [:]
        }
        let metadata = try info(app), original = try info(host)
        guard let version = metadata["CFBundleShortVersionString"] as? String, newer(version,than:current),
              expected == nil || expected == version else { throw UpdateFailure("请选择版本高于 \(current) 的 Whyboard 安装包。") }
        guard metadata["WhyboardArchitecture"] as? String == architecture,
              let minimum = metadata["LSMinimumSystemVersion"] as? String,
              fm.fileExists(atPath:app.appendingPathComponent("Contents/Resources/server/desktop.cjs").path) else { throw UpdateFailure("安装包不适用于此 Mac。") }
        let os = ProcessInfo.processInfo.operatingSystemVersion
        guard minimum.compare("\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",options:.numeric) != .orderedDescending else { throw UpdateFailure("此版本需要 macOS \(minimum) 或更高版本。") }
        let revision = metadata["WhyboardNativeRevision"] as? String
        return UpdatePackage(version:version,app:app,hot:revision != nil && revision == original["WhyboardNativeRevision"] as? String)
    }

    static func stage(_ image: URL, current: String, expected: String? = nil, host: URL = Bundle.main.bundleURL) throws -> UpdatePackage {
        let fm = FileManager.default, dir = storage.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let mount = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let app = dir.appendingPathComponent("Whyboard.app")
        do {
            try run("/usr/bin/hdiutil",["attach","-readonly","-nobrowse","-noautoopen","-mountpoint",mount.path,image.path],"无法打开磁盘映像，请选择 Whyboard 的 DMG 文件。")
            defer { _ = try? run("/usr/bin/hdiutil",["detach",mount.path],"卸载失败") }
            try fm.copyItem(at:mount.appendingPathComponent("Whyboard.app"),to:app)
            return try verify(app,current:current,expected:expected,host:host)
        } catch { try? fm.removeItem(at:dir); throw error }
    }

    // Prepare on the destination volume. A single swap leaves a complete backup next to the app.
    func prepareReplacement(host: URL = Bundle.main.bundleURL) throws -> URL {
        let fm = FileManager.default, dir = host.deletingLastPathComponent().appendingPathComponent(".Whyboard-backup-"+UUID().uuidString)
        try fm.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        let copy = dir.appendingPathComponent("Whyboard.app")
        do {
            try fm.copyItem(at:app,to:copy)
            _ = try Self.verify(copy,current:Self.installed,expected:version,host:host)
            return copy
        } catch { try? fm.removeItem(at:dir); throw error }
    }
    static func swap(_ copy: URL, host: URL = Bundle.main.bundleURL) throws {
        guard renamex_np(copy.path,host.path,UInt32(RENAME_SWAP)) == 0 else { throw UpdateFailure("无法替换应用，请确认应用目录可写，或手动安装。") }
    }
}

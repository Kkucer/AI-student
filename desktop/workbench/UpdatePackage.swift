import Foundation
import CryptoKit

struct UpdateFailure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

struct UpdatePackage {
    static let repository = "git@github.com:Kkucer/AI-student.git"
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
    static func latest(_ refs: String) throws -> String {
        let start = "refs/heads/" + prefix
        let versions = refs.split(separator: "\n").compactMap { line -> String? in
            let parts = line.split(separator: "\t")
            guard parts.count == 2, parts[1].hasPrefix(start) else { return nil }
            let version = String(parts[1].dropFirst(start.count))
            return valid(version) ? version : nil
        }
        guard let result = versions.max(by: { newer($1, than: $0) }) else { throw UpdateFailure("GitHub 暂无适用于此 Mac 的安装包。") }
        return result
    }

    // Use only fixed executables and arguments, never a command supplied by the page or feed.
    @discardableResult private static func run(_ path: String, _ args: [String], _ failure: String,
                                               timeout: Double = 45, output: URL? = nil) throws -> String {
        let task = Process(), pipe = Pipe()
        task.executableURL = URL(fileURLWithPath: path)
        task.arguments = args
        task.currentDirectoryURL = FileManager.default.temporaryDirectory
        task.environment = ["HOME":NSHomeDirectory(), "PATH":"/usr/bin:/bin:/usr/sbin:/sbin", "GIT_TERMINAL_PROMPT":"0",
                            "SSH_AUTH_SOCK":ProcessInfo.processInfo.environment["SSH_AUTH_SOCK"] ?? "",
                            "GIT_SSH_COMMAND":"/usr/bin/ssh -o BatchMode=yes -o ConnectTimeout=12 -o StrictHostKeyChecking=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=2"]
        task.standardInput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        var file: FileHandle?
        if let output {
            try Data().write(to:output, options:.withoutOverwriting)
            file = try FileHandle(forWritingTo:output)
            task.standardOutput = file
        } else { task.standardOutput = pipe }
        defer { try? file?.close() }
        try task.run()
        let limit = DispatchWorkItem { if task.isRunning { task.terminate() } }
        DispatchQueue.global().asyncAfter(deadline:.now()+timeout,execute:limit)
        defer { limit.cancel() }
        let data = output == nil ? pipe.fileHandleForReading.readDataToEndOfFile() : Data()
        task.waitUntilExit()
        guard task.terminationStatus == 0 else { throw UpdateFailure(failure) }
        return String(decoding:data, as:UTF8.self)
    }
    private static let networkError = "无法访问 GitHub。请检查网络、Git 和私有仓库 SSH 权限，或选择本地安装包。"
    static func check() throws -> String {
        try latest(run("/usr/bin/git", ["ls-remote","--heads",repository,"refs/heads/"+prefix+"*"],networkError))
    }
    static func download(_ version: String, current: String, host: URL = Bundle.main.bundleURL) throws -> UpdatePackage {
        guard newer(version, than:current) else { throw UpdateFailure("版本号无效。") }
        let fm = FileManager.default, dir = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer { try? fm.removeItem(at:dir) }
        // A shallow bare clone fetches only this package; no checkout, filters or repository scripts.
        let repo = dir.appendingPathComponent("package.git")
        try run("/usr/bin/git",["clone","--bare","--single-branch","--no-tags","--depth=1","--branch",prefix+version,repository,repo.path],networkError,timeout:600)
        let name = "Whyboard-\(version)-\(architecture).dmg", image = dir.appendingPathComponent(name)
        let git = ["--git-dir",repo.path,"show"]
        let invalid = "安装包不完整，请重新下载。"
        let checksum = try run("/usr/bin/git",git+["HEAD:SHA256SUMS"],invalid)
        try run("/usr/bin/git",git+["HEAD:"+name],invalid,output:image)
        let digest = SHA256.hash(data:try Data(contentsOf:image,options:.mappedIfSafe)).map { String(format:"%02x",$0) }.joined()
        guard checksum == "\(digest)  \(name)\n" else { throw UpdateFailure(invalid) }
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

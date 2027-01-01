import Foundation

@main struct UpdatesTest {
    static func main() throws {
        let args = CommandLine.arguments
        let fm = FileManager.default
        let source = URL(fileURLWithPath:args[1]).standardizedFileURL
        let version = args[2]
        let refs = ["1.2.3","1.11.0","2.0.0-beta","2.00.0","4.1","1.3.2"].map { "abc\trefs/heads/\(UpdatePackage.prefix)\($0)" }.joined(separator:"\n")
        let selected = try UpdatePackage.latest(refs)
        precondition(selected == "1.11.0" && !UpdatePackage.newer(version,than:version))
        print("PASS numeric version ordering and release filtering")
        let package: UpdatePackage
        if args[3] == "--remote" {
            let remote = try UpdatePackage.check()
            precondition(remote == version)
            let metadata = try PropertyListSerialization.propertyList(from:Data(contentsOf:source.appendingPathComponent("Contents/Info.plist")),format:nil) as! [String:Any]
            let installed = metadata["CFBundleShortVersionString"] as! String
            let index = try DeltaIndex.load(version)
            var usedDelta = false, usedFull = false
            package = try UpdatePackage.download(version,current:installed == version ? "1.0.0" : installed,host:source,index:index,progress:{ text in
                if text.contains("重建") { usedDelta = true }
                if text.contains("完整") { usedFull = true }
                if !text.contains("%") || text.contains("100%") { print(text) }
            })
            if args.contains("--delta") { precondition(usedDelta && !usedFull) }
            print("PASS GitHub version, download and SHA-256")
        } else {
            package = try UpdatePackage.stage(URL(fileURLWithPath:args[3]),current:"1.0.0",expected:version,host:source)
        }
        defer { try? fm.removeItem(at:package.app.deletingLastPathComponent()) }
        let restart = args.dropFirst(4).contains("--restart")
        precondition(package.hot == !restart && package.version == version)
        print("PASS read-only DMG, signed app, reader and compatibility")
        do {
            _ = try UpdatePackage.verify(package.app,current:version,host:source)
            fatalError("Allowed reinstallation")
        } catch is UpdateFailure { print("PASS reject same version") }
        let dir = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:dir,withIntermediateDirectories:false)
        defer { try? fm.removeItem(at:dir) }
        let app = dir.appendingPathComponent("Whyboard.app")
        try fm.copyItem(at:source,to:app)
        let copy = try package.prepareReplacement(host:app)
        let before = try fm.attributesOfItem(atPath:app.path)[.systemFileNumber] as! NSNumber
        try UpdatePackage.swap(copy,host:app)
        let backup = try fm.attributesOfItem(atPath:copy.path)[.systemFileNumber] as! NSNumber
        precondition(backup == before)
        _ = try UpdatePackage.verify(app,current:"1.0.0",host:source)
        print("PASS atomic replacement and backup in isolated folder")
        try Data("bad".utf8).write(to:app.appendingPathComponent("Contents/Resources/server/desktop.cjs"))
        do {
            _ = try UpdatePackage.verify(app,current:"1.0.0",host:source)
            fatalError("Accepted modified server")
        } catch is UpdateFailure { print("PASS reject tampered web resources") }
    }
}

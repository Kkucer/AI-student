import Foundation

// Use signed applications and the actual generated patch, with file reads in
// place of HTTPS. Every swap and damage simulation uses a temporary copy.
@main struct DeltaTest {
    static func main() throws {
        let args = CommandLine.arguments, fm = FileManager.default
        let base = URL(fileURLWithPath:args[1]).standardizedFileURL
        let target = URL(fileURLWithPath:args[2]).standardizedFileURL
        let feed = URL(fileURLWithPath:args[3]).standardizedFileURL
        let index = try JSONDecoder().decode(DeltaIndex.self,from:Data(contentsOf:feed.appendingPathComponent("index.json")))
        let version = index.version
        let info = try PropertyListSerialization.propertyList(from:Data(contentsOf:base.appendingPathComponent("Contents/Info.plist")),format:nil) as! [String:Any]
        let from = info["CFBundleShortVersionString"] as! String
        let filename = "from-\(from).delta", image = "Whyboard-\(version)-arm64.dmg"
        guard let patch = index.patch(from:from) else { fatalError("No patch for \(from)") }
        precondition(index.patch(from:"0.0.0") == nil && index.patch(from:"../bad") == nil)
        var requests = [String](), messages = [String](), corrupt = false
        let transfer: UpdatePackage.Transfer = { requested, name, limit, progress in
            precondition(requested == version && [filename,image].contains(name))
            requests.append(name)
            let root = name == image ? feed.deletingLastPathComponent() : feed
            var bytes = try Data(contentsOf:root.appendingPathComponent(name))
            precondition(bytes.count == limit)
            if corrupt && name == filename { bytes[0] ^= 1 }
            progress(limit/2); progress(limit)
            return bytes
        }
        func load(_ active:URL? = nil) throws -> UpdatePackage {
            requests = []; messages = []
            return try UpdatePackage.download(version,current:from,host:base,active:active,index:index,
                                              transfer:transfer,progress:{ messages.append($0) })
        }
        let result = try load()
        defer { try? fm.removeItem(at:result.app.deletingLastPathComponent()) }
        precondition(requests == [filename], "Unexpected fallback: \(messages)")
        precondition(messages.contains(where:{ $0.contains("100%") && $0.contains(patch.asset.size) }))
        precondition(result.version == version && result.hot == args.contains("--hot"))
        func inventory(_ path: URL) throws -> [String:String] {
            let root = path.resolvingSymlinksInPath()
            var files = [String:String]()
            for name in try fm.subpathsOfDirectory(atPath:root.path) {
                let file = root.appendingPathComponent(name)
                let attrs = try fm.attributesOfItem(atPath:file.path)
                let mode = (attrs[.posixPermissions] as! NSNumber).stringValue
                switch attrs[.type] as! FileAttributeType {
                case .typeSymbolicLink: files[name] = try fm.destinationOfSymbolicLink(atPath:file.path)
                case .typeDirectory: files[name] = mode
                default: files[name] = mode + Delta.digest(try Data(contentsOf:file,options:.mappedIfSafe))
                }
            }
            return files
        }
        let actual = try inventory(result.app), expected = try inventory(target)
        precondition(actual == expected)
        print("PASS \(from) → \(version), \(patch.asset.bytes) bytes only; verified \(actual.count) entries, links, permissions, signatures and \(result.hot ? "hot" : "restart") mode")
        let temp = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:temp,withIntermediateDirectories:false)
        defer { try? fm.removeItem(at:temp) }
        let copy = temp.appendingPathComponent("Whyboard.app")
        try fm.copyItem(at:base,to:copy)
        let backup = try result.prepareReplacement(host:copy)
        try UpdatePackage.swap(backup,host:copy)
        _ = try UpdatePackage.verify(copy,current:from,expected:version,host:base)
        try UpdatePackage.swap(backup,host:copy)
        let restored = try inventory(copy), original = try inventory(base)
        precondition(restored == original)
        print("PASS atomic install and full restoration")
        guard args.contains("--fallback") else { return }
        corrupt = true
        let fallback = try load()
        defer { try? fm.removeItem(at:fallback.app.deletingLastPathComponent()) }
        precondition(requests == [filename,image] && messages.contains(where:{$0.contains("增量更新失败")}))
        print("PASS corrupt transfer → verified full image")
        corrupt = false
        try fm.removeItem(at:copy.appendingPathComponent("Contents/Helpers/Whyboard Service.app/Contents/MacOS/node"))
        let recovered = try load(copy)
        defer { try? fm.removeItem(at:recovered.app.deletingLastPathComponent()) }
        precondition(requests == [filename,image] && recovered.version == version)
        print("PASS missing active resource → verified full image")
        let noIndex = try UpdatePackage.download(version,current:from,host:base,transfer:{ requested,name,limit,_ in
            precondition(requested == version && ["SHA256SUMS",image].contains(name))
            let data = try Data(contentsOf:feed.deletingLastPathComponent().appendingPathComponent(name))
            precondition(data.count <= limit)
            return data
        },progress:{_ in})
        defer { try? fm.removeItem(at:noIndex.app.deletingLastPathComponent()) }
        precondition(noIndex.version == version && noIndex.hot == result.hot)
        print("PASS no index → checksum and signed full image without Git")
    }
}

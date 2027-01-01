import Foundation

// Exercise the production retry and validation paths without relying on a live
// release, the user's environment, or a GitHub account.
@main struct UpdateNetworkTest {
    static func main() throws {
        typealias Package = UpdatePackage
        let version = "1.2.1", arch = Package.architecture
        let name = "Whyboard-\(version)-\(arch).dmg"
        let bytes = Data("sample".utf8), hash = Delta.digest(bytes)
        let sums = Data("\(hash)  \(name)\n".utf8)
        let refs = try JSONSerialization.data(withJSONObject:
            ["1.1.18","1.2.1","1.3.0-beta","1.01.0","2.0"].map { ["ref":"refs/heads/macos-\(arch)-\($0)"] } +
            [["ref":"refs/heads/macos-other-9.9.9"]])
        var requests = [String]()
        func record(_ url:String) {
            precondition(url.hasPrefix("https://") && URL(string:url)?.user == nil)
            requests.append(url)
        }
        func fails(_ message:String, _ perform:() throws -> Void) {
            do { try perform(); fatalError("Unexpected success: \(message)") }
            catch { precondition(error.localizedDescription.contains(message),error.localizedDescription) }
        }
        let current = try Package.check { url,_,_ in record(url); return refs }
        precondition(current == version && requests.count == 1 && requests[0].hasPrefix("https://api.github.com/"))
        requests = []
        let backup = try Package.check { url,_,_ in
            record(url)
            if url.hasSuffix("/latest/download/SHA256SUMS") { return sums }
            throw URLError(.timedOut)
        }
        precondition(backup == version && requests.count == 2)
        requests = []
        let recovered = try Package.check { url,_,_ in
            record(url)
            if requests.count == 1 { throw URLError(.cannotConnectToHost) }
            if requests.count == 2 { return Data("\(hash)  Whyboard-9.9.9-other.dmg\n".utf8) }
            return refs
        }
        precondition(recovered == version && requests.count == 3 && requests.first == requests.last)
        requests = []
        fails("超时") { _ = try Package.check { url,_,_ in record(url); throw URLError(.timedOut) } }
        precondition(requests.count == 3)
        fails("无法连接 GitHub") { _ = try Package.check { _,_,_ in throw URLError(.notConnectedToInternet) } }
        fails("数据无效") { _ = try Package.check { _,_,_ in Data("<html>Login</html>".utf8) } }
        print("PASS public version lookup, release fallback, numeric filtering, bounded retries and error messages")

        let manifest = try JSONSerialization.data(withJSONObject:["format":1,"version":version,"architecture":arch,
            "full":["bytes":bytes.count,"sha256":hash],"patches":[:]])
        requests = []
        let index = try Package.index(version) { url,limit,_ in
            record(url); precondition(limit == 32768)
            return requests.count == 1 ? Data("{}".utf8) : manifest
        }
        precondition(index.full.sha256 == hash && requests.count == 2 && requests[1].hasSuffix("/contents/index.json?ref=delta-\(arch)-\(version)"))
        requests = []
        var progress = [Int]()
        let patch = try Package.fetch(version,"from-1.1.17.delta",limit:bytes.count,progress:{progress.append($0)}) { url,limit,report in
            record(url)
            if requests.count == 1 { report(3); throw URLError(.networkConnectionLost) }
            precondition(url.hasPrefix("https://api.github.com/") && limit == bytes.count)
            report(bytes.count); return bytes
        }
        precondition(patch == bytes && requests.count == 2 && progress == [3,0,bytes.count])
        requests = []
        let image = try Package.fetch(version,name,limit:bytes.count,using:{ url,_,_ in
            record(url)
            if requests.count == 1 { return bytes.dropLast() }
            if requests.count == 2 { throw URLError(.timedOut) }
            precondition(url.hasSuffix("/releases/download/v\(version)/\(name)")); return bytes
        })
        precondition(image == bytes && requests.count == 3)
        fails("下载更新失败") { _ = try Package.fetch(version,name,limit:bytes.count,using:{ _,_,_ in throw URLError(.timedOut) }) }
        fails("文件名") { _ = try Package.fetch(version,"../other.dmg",limit:10,using:{ _,_,_ in fatalError() }) }
        fails("文件名") { _ = try Package.fetch("../1.1.17","SHA256SUMS",limit:10,using:{ _,_,_ in fatalError() }) }
        print("PASS alternate metadata, patch and DMG endpoints, interrupted progress and path checks")

        fails("版本与校验清单不符") {
            _ = try Package.download(version,current:"1.1.18",transfer:{ _,file,_,_ in
                precondition(file == "SHA256SUMS"); return Data("\(hash)  Whyboard-1.2.2-\(arch).dmg\n".utf8)
            },progress:{_ in})
        }
        fails("校验失败") {
            _ = try Package.download(version,current:"1.1.18",transfer:{ _,file,_,_ in
                file == "SHA256SUMS" ? sums : Data("broken".utf8)
            },progress:{_ in})
        }
        fails("校验失败") {
            _ = try Package.download(version,current:"1.1.18",index:index,transfer:{ _,file,_,_ in
                precondition(file == name); return Data("broken".utf8)
            },progress:{_ in})
        }
        print("PASS wrong-version checksums and corrupt images rejected with and without the delta index")
        if CommandLine.arguments.contains("--live") {
            let latest = try Package.check()
            let live = try Package.index(latest)
            let sum = try Package.fetch(latest,"SHA256SUMS",limit:512)
            precondition(String(decoding:sum,as:UTF8.self).hasPrefix(live.full.sha256+"  "))
            print("PASS live HTTPS lookup, index and full image checksum for \(latest)")
        }
    }
}

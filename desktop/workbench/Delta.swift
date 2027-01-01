import Foundation
import Compression
import CryptoKit

// The feed describes bytes only. All URLs are derived from validated versions;
// the installed signing identity remains the authority for the rebuilt bundle.
struct DeltaIndex: Decodable {
    struct Asset: Decodable {
        let bytes: Int
        let sha256: String
        var valid: Bool { (1...104857600).contains(bytes) && sha256.wholeMatch(of: #/[0-9a-f]{64}/#) != nil }
        var size: String { String(format:"%.2f MB", Double(bytes)/1e6) }
    }
    struct Patch: Decodable {
        let asset: Asset
        let expanded: Int
    }
    let format: Int
    let version, architecture: String
    let full: Asset
    let patches: [String:Patch]

    func patch(from base: String) -> Patch? {
        guard UpdatePackage.valid(base), UpdatePackage.newer(version,than:base),
              let patch = patches[base], patch.asset.valid, patch.asset.bytes < full.bytes,
              (1...96*1024*1024).contains(patch.expanded) else { return nil }
        return patch
    }
    static func load(_ version: String) throws -> Self {
        let data = try UpdatePackage.fetch(version,"index.json",limit:32768)
        let index = try JSONDecoder().decode(Self.self,from:data)
        guard index.format == 1, index.version == version, index.architecture == UpdatePackage.architecture,
              index.full.valid else { throw Delta.invalid }
        return index
    }
}

enum Delta {
    static let invalid = UpdateFailure("增量包与本机版本不匹配，或文件校验失败。")
    struct Entry: Decodable {
        let path: String
        let mode: Int
        let hash, link: String?
        // Only the first occurrence of a new hash carries bytes in the payload.
        let length: Int?
    }
    static func digest(_ bytes: Data) -> String {
        SHA256.hash(data:bytes).map { String(format:"%02x",$0) }.joined()
    }

    private static func inventory(_ base: URL) throws -> [String: URL] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey,.isSymbolicLinkKey]
        guard let files = FileManager.default.enumerator(at:base,includingPropertiesForKeys:Array(keys)) else { throw invalid }
        var result = [String:URL]()
        for case let file as URL in files {
            let flags = try file.resourceValues(forKeys:keys)
            // DirectoryEnumerator already skips links. skipDescendants() here
            // would also hide the next real directory in some macOS versions.
            if flags.isSymbolicLink == true { continue }
            if flags.isRegularFile == true {
                result[digest(try Data(contentsOf:file,options:.mappedIfSafe))] = file
            }
        }
        return result
    }

    // A relative link may walk up to Contents, never above it. No files are
    // written through a link: create every link last in a new private directory.
    private static func validLink(_ target:String, parentDepth:Int) -> Bool {
        guard !target.isEmpty, !target.hasPrefix("/"), !target.contains("\0"), target.utf8.count < 1024 else { return false }
        var depth = parentDepth
        for component in target.split(separator:"/") where component != "." {
            depth += component == ".." ? -1 : 1
            if depth < 1 { return false }
        }
        return true
    }

    static func rebuild(_ compressed: Data, patch: DeltaIndex.Patch, base: URL, host: URL,
                        current: String, version: String) throws -> UpdatePackage {
        guard patch.asset.valid, compressed.count == patch.asset.bytes, digest(compressed) == patch.asset.sha256,
              (1...96*1024*1024).contains(patch.expanded) else { throw invalid }
        // Raw DEFLATE. One spare byte detects expansion beyond the declared size.
        var unpacked = Data(count:patch.expanded+1)
        let count = unpacked.withUnsafeMutableBytes { dst in compressed.withUnsafeBytes { src in
            compression_decode_buffer(dst.bindMemory(to:UInt8.self).baseAddress!,dst.count,
                                      src.bindMemory(to:UInt8.self).baseAddress!,src.count,nil,COMPRESSION_ZLIB)
        }}
        guard count == patch.expanded, let end = unpacked.firstIndex(of:10), end < 4*1024*1024 else { throw invalid }
        let entries = try JSONDecoder().decode([Entry].self,from:unpacked.prefix(end))
        guard entries.count <= 12000 else { throw invalid }
        var sources = try inventory(base)
        let fm = FileManager.default, dir = UpdatePackage.storage.appendingPathComponent(UUID().uuidString)
        let app = dir.appendingPathComponent("Whyboard.app")
        try fm.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        do {
            try fm.createDirectory(at:app,withIntermediateDirectories:false)
            var offset = end+1, total = 0, directories: Set<String> = [""], paths = Set<String>()
            var links = [(URL,String)]()
            for item in entries {
                let parts = item.path.components(separatedBy:"/")
                guard parts.first == "Contents", item.path.utf8.count < 1024, !item.path.contains("\0"),
                      parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }),
                      directories.contains(parts.dropLast().joined(separator:"/")), paths.insert(item.path).inserted else { throw invalid }
                let url = app.appendingPathComponent(item.path)
                if let hash = item.hash {
                    guard item.link == nil, [0o600,0o644,0o755].contains(item.mode) else { throw invalid }
                    let bytes: Data
                    if let length = item.length {
                        guard length >= 0 && length <= count-offset else { throw invalid }
                        bytes = unpacked.subdata(in:offset..<(offset+length)); offset += length
                    } else {
                        guard let source = sources[hash] else { throw invalid }
                        bytes = try Data(contentsOf:source,options:.mappedIfSafe)
                    }
                    total += bytes.count
                    guard total <= 512*1024*1024, digest(bytes) == hash else { throw invalid }
                    try bytes.write(to:url,options:.withoutOverwriting)
                    try fm.setAttributes([.posixPermissions:item.mode],ofItemAtPath:url.path)
                    sources[hash] = url
                } else if let target = item.link {
                    guard validLink(target,parentDepth:parts.count-1) else { throw invalid }
                    links.append((url,target))
                } else {
                    guard item.mode == 0o755 else { throw invalid }
                    try fm.createDirectory(at:url,withIntermediateDirectories:false,attributes:[.posixPermissions:item.mode])
                    directories.insert(item.path)
                }
            }
            guard offset == count else { throw invalid }
            for (url,target) in links { try fm.createSymbolicLink(atPath:url.path,withDestinationPath:target) }
            for (url,_) in links {
                guard url.resolvingSymlinksInPath().path.hasPrefix(app.path+"/Contents/"), fm.fileExists(atPath:url.path) else { throw invalid }
            }
            return try UpdatePackage.verify(app,current:current,expected:version,host:host)
        } catch { try? fm.removeItem(at:dir); throw error }
    }
}

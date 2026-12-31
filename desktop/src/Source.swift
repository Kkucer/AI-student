import AppKit
import PDFKit
import Vision

struct Source {
    let title:String
    let url:URL?
    private var pdfPage:String? {
        guard let url,url.pathExtension.lowercased()=="pdf" else {return nil}
        return url.fragment?.split(separator:"&").first(where:{$0.lowercased().hasPrefix("page=")}).map{String($0.dropFirst(5))}
    }
    var key:String {
        guard let url else {return ""}
        if pdfPage != nil {
            return String(url.absoluteString.prefix(while:{$0 != "#"}))
        }
        return url.absoluteString
    }
    var info:Object {
        var result:Object=["title":title,"key":key,"url":url?.absoluteString ?? ""]
        if let value=pdfPage,let page=Int(value),page>0 {result["loc"]="第 \(page) 页"}
        return result
    }

    func chosen(_ attachment:Object)->Object {
        var result=info
        result["chosen"]=true
        for field in ["quote","loc","image","manual"] {result[field]=attachment[field]}
        return result
    }
    init(title:String,url:URL?) {
        self.title = title
        guard var parts = url.flatMap({URLComponents(url:$0,resolvingAgainstBaseURL:false)}),
              ["file","http","https"].contains(parts.scheme?.lowercased()),
              parts.scheme=="file" || parts.host?.isEmpty==false else { self.url = nil; return }
        parts.user = nil; parts.password = nil
        self.url = parts.url
    }
    static func read(_ app:NSRunningApplication, selection:Bool, bounds:((NSRect)->Void)?=nil) -> (Source,String)? {
        guard AXIsProcessTrusted(),app.processIdentifier != getpid() else { return nil }
        let root = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(root,0.25)
        func value(_ element:AXUIElement?,_ attribute:String)->CFTypeRef? {
            var result:CFTypeRef?
            if let element { AXUIElementCopyAttributeValue(element,attribute as CFString,&result) }
            return result
        }
        func child(_ element:AXUIElement?,_ attribute:String)->AXUIElement? {
            guard let item = value(element,attribute),CFGetTypeID(item)==AXUIElementGetTypeID() else { return nil }
            return (item as! AXUIElement)
        }
        guard let window = child(root,kAXFocusedWindowAttribute),let title = value(window,kAXTitleAttribute) as? String,!title.isEmpty else { return nil }
        func address(_ attribute:CFTypeRef?)->URL? {
            if let url=attribute as? URL {return url}
            guard let string=attribute as? String else {return nil}
            return string.hasPrefix("/") ? URL(fileURLWithPath:string) : URL(string:string)
        }
        var url = address(value(window,kAXDocumentAttribute))
        var focus = child(root,kAXFocusedUIElementAttribute)
        var text = ""
        for _ in 0..<10 {
            guard let current = focus else { break }
            if value(current,kAXSubroleAttribute) as? String == kAXSecureTextFieldSubrole { return nil }
            if selection && text.isEmpty {
                text = value(current,kAXSelectedTextAttribute) as? String ?? ""
                if !text.isEmpty,let bounds,let range=value(current,kAXSelectedTextRangeAttribute) {
                    var result:CFTypeRef?,rect=CGRect.zero
                    if AXUIElementCopyParameterizedAttributeValue(current,kAXBoundsForRangeParameterizedAttribute as CFString,range,&result) == .success,
                       let result,CFGetTypeID(result)==AXValueGetTypeID(),AXValueGetValue(result as! AXValue,.cgRect,&rect),!rect.isEmpty {
                        bounds(flipScreenRect(rect))
                    }
                }
            }
            if value(current,kAXRoleAttribute) as? String == "AXWebArea" {
                url = address(value(current,kAXURLAttribute)) ?? url
                break
            }
            focus = child(current,kAXParentAttribute)
        }
        return (Source(title:title,url:url),text.trimmingCharacters(in:.whitespacesAndNewlines))
    }
    static func pageNumber(_ location:String)->Int? {
        let text=location.trimmingCharacters(in:.whitespacesAndNewlines)
        guard let match=text.wholeMatch(of: #/第?\s*([0-9]+)\s*页?/#),let number=Int(match.1),number>0 else {return nil}
        return number
    }
    static func page(for quote:String,in document:PDFDocument)->Int? {
        guard quote.count>=5,!document.isLocked else { return nil }
        let hits = document.findString(String(quote.prefix(120)),withOptions:[.caseInsensitive])
        let pages = Set(hits.compactMap{$0.pages.first}.map{document.index(for:$0)})
        return pages.count==1 ? pages.first!+1 : nil
    }
    static func recognize(_ image:CGImage)throws->String {
        try lines(image,in:CGRect(x:0,y:0,width:1,height:1)).map(\.text).joined(separator:"\n")
    }
    struct Line {
        let text:String
        let rect:CGRect
    }
    // Vision and AppKit both start at the bottom left. Use the actual crop in
    // screen points, not the pixel dimensions of a Retina screenshot.
    static func lines(_ image:CGImage,in area:CGRect)throws->[Line] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        let supported = try request.supportedRecognitionLanguages()
        request.recognitionLanguages = ["zh-Hans","zh-Hant","en-US"].filter{supported.contains($0)}
        try VNImageRequestHandler(cgImage:image).perform([request])
        return (request.results ?? []).compactMap { observation in
            guard let text=observation.topCandidates(1).first?.string.trimmingCharacters(in:.whitespacesAndNewlines),!text.isEmpty else {return nil}
            let box=observation.boundingBox
            return Line(text:text,rect:CGRect(x:area.minX+area.width*box.minX,y:area.minY+area.height*box.minY,width:area.width*box.width,height:area.height*box.height))
        }
    }
    static func flipScreenRect(_ rect:CGRect)->CGRect {
        CGRect(x:rect.minX,y:(NSScreen.screens.first?.frame.maxY ?? 0)-rect.maxY,width:rect.width,height:rect.height)
    }
    static func screenshotData(region:CGRect?=nil)throws->Data? {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer { try? FileManager.default.removeItem(at:directory) }
        let file = directory.appendingPathComponent("clip.png")
        let task = Process()
        task.executableURL = URL(fileURLWithPath:"/usr/sbin/screencapture")
        let options=region.map { ["-R\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height))"] } ?? ["-i","-s"]
        task.arguments = options+["-x","-t","png",file.path]
        try task.run(); task.waitUntilExit()
        guard task.terminationStatus==0,let data=try? Data(contentsOf:file) else {return nil}
        return data
    }
    static func screenshot()throws->Object? {
        try screenshotData().flatMap(captureInfo)
    }
    static func captureInfo(_ data:Data)->Object? {
        guard let source=CGImageSourceCreateWithData(data as CFData,nil),let image=CGImageSourceCreateImageAtIndex(source,0,nil) else { return nil }
        return ["image":data.base64EncodedString(),"quote":(try? recognize(image)) ?? ""]
    }
}

struct LocalStore {
    static let limit=10
    let directory:URL
    var file:URL { directory.appendingPathComponent("records.json") }
    func read()throws->Object {
        if !FileManager.default.fileExists(atPath:file.path) { return ["documents":[]] }
        guard let state=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? Object,
              state["documents"] is [Object] else { throw CocoaError(.fileReadCorruptFile) }
        return state
    }
    func save(_ state:Object)throws {
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try JSONSerialization.data(withJSONObject:state).write(to:file,options:.atomic)
        try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:file.path)
    }
    struct Entry {
        let source:String,question:String,quote:String,answer:String,explanation:String
        let timestamp:Double
        var latex=""
        var annotation:Object=[:]
        var id=UUID().uuidString,session="",parent=""
        var documentKey="",location=""

        var turns:[Object] {
            let prompt=question.trimmingCharacters(in:.whitespacesAndNewlines)
            let response=explanation.isEmpty ? (annotation["message"] as? String ?? "") : explanation
            let reply=response.trimmingCharacters(in:.whitespacesAndNewlines)
            guard !prompt.isEmpty,!reply.isEmpty else {return []}
            return [["role":"user","content":String(decoding:prompt.utf16.prefix(2000),as:UTF16.self)],
                    ["role":"assistant","content":String(decoding:reply.utf16.prefix(2000),as:UTF16.self)]]
        }

        // Walk only retained ancestors. A follow-up to an older turn starts a
        // branch, so later replies and other selections must not leak into it.
        func conversation(in entries:[Entry])->[Object] {
            var history=[Object](),seen=Set<String>(),item=self
            while history.count<8,seen.insert(item.id).inserted {
                let pair=item.turns
                guard !pair.isEmpty else {break}
                history.insert(contentsOf:pair,at:0)
                guard !session.isEmpty,!item.parent.isEmpty,let prior=entries.first(where:{
                    $0.id==item.parent && ($0.session.isEmpty ? $0.id : $0.session)==session && $0.documentKey==documentKey && $0.timestamp<=item.timestamp
                }) else {break}
                item=prior
            }
            return history
        }
    }
    func entries()throws->[Entry] {
        let documents=try read()["documents"] as? [Object] ?? []
        var result=[Entry]()
        for doc in documents {
            let title=doc["title"] as? String ?? "屏幕摘录"
            var previous=[String:String]()
            for item in doc["entries"] as? [Object] ?? [] {
                let location=item["loc"] as? String ?? ""
                let annotation=item["annotation"] as? Object ?? [:]
                let id=item["id"] as? String ?? UUID().uuidString
                let session=item["kind"] as? String=="chat" ? item["session"] as? String ?? "" : ""
                // Before 1.1.13 each selection had a linear session, without parent IDs.
                let parent=item["parent"] as? String ?? previous[session] ?? ""
                if !session.isEmpty {previous[session]=id}
                result.append(Entry(source:[title,location].filter{!$0.isEmpty}.joined(separator:" · "),
                    question:item["text"] as? String ?? "",quote:item["quote"] as? String ?? "",
                    answer:item["answer"] as? String ?? "",explanation:item["ai"] as? String ?? "",
                    timestamp:item["created"] as? Double ?? 0,latex:item["latex"] as? String ?? annotation["latex"] as? String ?? "",
                    annotation:annotation,id:id,session:session,parent:parent,documentKey:doc["key"] as? String ?? "",location:location))
            }
        }
        return Array(result.sorted{$0.timestamp>$1.timestamp}.prefix(Self.limit))
    }
    // Limit the native journal globally, including when upgrading an older journal.
    // Preserve unrelated legacy notes, drafts and document metadata.
    private func trimmed(_ documents:[Object])->[Object] {
        var chats=[(document:Int,row:Int,date:Double)]()
        for (d,doc) in documents.enumerated() {
            for (i,item) in (doc["entries"] as? [Object] ?? []).enumerated() where item["kind"] as? String=="chat" {
                chats.append((d,i,item["created"] as? Double ?? 0))
            }
        }
        let expired=Dictionary(grouping:chats.sorted{$0.date>$1.date}.dropFirst(Self.limit),by:{$0.document})
        return documents.enumerated().compactMap { d,original in
            guard let removed=expired[d],let rows=original["entries"] as? [Object] else {return original}
            var doc=original
            let indexes=Set(removed.map(\.row))
            let kept=rows.enumerated().compactMap{indexes.contains($0.offset) ? nil : $0.element}
            if kept.isEmpty,Set(doc.keys).isSubset(of:["id","key","title","url","entries","draft","quote","loc"]),
               ["draft","quote","loc"].allSatisfy({doc[$0] as? String==""}) {return nil}
            doc["entries"]=kept
            return doc
        }
    }
    func pruneHistory()throws {
        var state=try read()
        guard let docs=state["documents"] as? [Object] else {return}
        let count=docs.reduce(0){$0+($1["entries"] as? [Object] ?? []).filter{$0["kind"] as? String=="chat"}.count}
        guard count>Self.limit else {return}
        state["documents"]=trimmed(docs);try save(state)
    }
    // A single entry holds the source, question and explanation. Keep legacy documents intact.
    func record(_ info:Object)throws {
        var state=try read()
        guard var documents=state["documents"] as? [Object],let session=info["session"] as? String,
              let question=info["text"] as? String,let answer=info["ai"] as? String else {throw CocoaError(.fileReadCorruptFile)}
        let address=info["key"] as? String ?? ""
        let key=address.isEmpty ? "excerpt:"+session : address
        if !documents.contains(where:{$0["key"] as? String==key}) {
            documents.insert(["id":UUID().uuidString,"title":info["title"] as? String ?? "屏幕摘录","key":key,"url":info["url"] as? String ?? "","entries":[Object](),"draft":"","quote":"","loc":""],at:0)
        }
        guard let i=documents.firstIndex(where:{$0["key"] as? String==key}),var entries=documents[i]["entries"] as? [Object] else {throw CocoaError(.fileReadCorruptFile)}
        var entry:Object=["id":info["id"] as? String ?? UUID().uuidString,"kind":"chat","session":session,"text":question,"ai":answer,"answer":"","resolved":false,"created":Date().timeIntervalSince1970]
        for field in ["quote","loc","annotation","latex","parent"] {entry[field]=info[field]}
        entries.append(entry);documents[i]["entries"]=entries;state["documents"]=trimmed(documents)
        try save(state)
    }
}

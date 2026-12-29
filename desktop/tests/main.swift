import AppKit
import PDFKit
import WebKit

func check(_ condition:Bool,_ label:String){
    guard condition else { fatalError(label) }
    print("PASS",label)
}
let args=CommandLine.arguments
if args[1]=="crop" {
    let png=FileHandle.standardInput.readDataToEndOfFile()
    guard let capture=Source.captureInfo(png), let text=capture["quote"] as? String else {exit(1)}
    print(text);exit(0)
}
if args[1]=="link" {
    let link=LocalLink()
    func output(_ object:Object){
        FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:object)+Data([10]))
    }
    link.changed={ connected in output(["connected":connected]) }
    try link.begin(port:Int(args[2])!) { url in output(["url":url!.absoluteString]) }
    DispatchQueue.global().async {
        while let line=readLine(){
            let input=try! JSONSerialization.jsonObject(with:Data(line.utf8)) as! Object
            DispatchQueue.main.async {
                link.send(input){ value,error in output(["value":value ?? NSNull(),"error":error ?? ""]) }
            }
        }
        exit(0)
    }
    dispatchMain()
}
let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
let store=LocalStore(directory:root)
let journal=LocalStore(directory:root.appendingPathComponent("journal"))
for session in ["first","first","other"] {try journal.record(["session":session,"title":"同名","text":"哪里用到了条件？","quote":"引文","ai":"讲解","loc":"第 2 页"])}
let docs=try journal.read()["documents"] as! [Object]
let recent=try journal.entries()
check(recent.count==3 && recent[0].source=="同名 · 第 2 页" && recent[0].explanation=="讲解" && recent[0].timestamp>=recent[2].timestamp,"one chronological history preserves the excerpt and source")
check(docs.count==2 && (docs[1]["entries"] as! [Object]).count==2 && (docs[0]["entries"] as! [Object])[0]["ai"] as? String=="讲解","one native history item per question with explanation, isolated by source")
let imported:[Object]=(0..<14).map{["kind":"chat","created":Double($0),"text":"旧问题\($0)"]}
try journal.save(["documents":[["entries":imported+[["kind":"note","text":"保留笔记"]],"draft":"旧草稿"]]])
try journal.pruneHistory()
let migrated=try journal.entries()
check(migrated.count==10 && migrated.last?.question=="旧问题4","upgrade limits the saved chat history")
for number in 1...14 {try journal.record(["session":"\(number)","title":"来源","text":"问题\(number)","ai":"解答","latex":"x^2"])}
let persisted=try journal.read()["documents"] as! [Object]
let trimmed=try LocalStore(directory:journal.directory).entries()
check(persisted.count==11 && persisted.last?["draft"] as? String=="旧草稿" && (persisted.last?["entries"] as? [Object])?.first?["text"] as? String=="保留笔记","expired excerpts are removed from disk while legacy notes and drafts survive")
check(trimmed.count==10 && trimmed.first?.question=="问题14" && trimmed.last?.question=="问题5" && trimmed.last?.latex=="x^2","ten newest answers across all sources survive a restart")
// Give the in-memory document a stable source identity for PDFKit selection tests.
final class SampleDocument:PDFDocument {
    override var documentURL:URL? {root.appendingPathComponent("reading.pdf")}
}
func sampleDocument()->PDFDocument {
    let data=NSMutableData()
    var box=CGRect(x:0,y:0,width:800,height:540)
    let context=CGContext(consumer:CGDataConsumer(data:data)!,mediaBox:&box,nil)!
    for n in 1...2 {
        context.beginPDFPage(nil)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current=NSGraphicsContext(cgContext:context,flipped:false)
        NSColor.white.setFill();box.fill()
        NSColor.black.setFill();CGRect(x:0,y:0,width:800,height:370).fill()
        ("WHYBOARD   \(n)" as NSString).draw(at:CGPoint(x:50,y:425),withAttributes:[.font:NSFont.systemFont(ofSize:32),.foregroundColor:NSColor.black])
        let heading:NSString = n==1 ? "二次式的配方" : "二次函数的顶点"
        heading.draw(at:CGPoint(x:50,y:255),withAttributes:[.font:NSFont.systemFont(ofSize:42),.foregroundColor:NSColor.white])
        NSGraphicsContext.restoreGraphicsState()
        context.endPDFPage()
    }
    context.closePDF()
    return SampleDocument(data:data as Data)!
}
let pdf=sampleDocument()
print("PDF pages:",pdf.pageCount,"AX trusted:",AXIsProcessTrusted())
var text="",number=0
for index in 0..<pdf.pageCount {
    let page=pdf.page(at:index)!
    let excerpt=page.string?.split(separator:"\n").map(String.init).first(where:{$0.count>6}) ?? ""
    if text.isEmpty,Source.page(for:excerpt,in:pdf)==index+1 {text=excerpt;number=index+1;break}
}
let page=pdf.page(at:0)!
let image=page.thumbnail(of:NSSize(width:1600,height:1600),for:.mediaBox)
let ocr=try Source.recognize(image.cgImage(forProposedRect:nil,context:nil,hints:nil)!)
print("PDF OCR:",ocr.prefix(100))
check(!ocr.isEmpty,"Vision OCR on actual PDF")
if text.isEmpty {text=String(ocr.prefix(70));number=1;print("Raster PDF: verifying manual page fallback")}
else {print("Located on page",number,text.prefix(70))}
check(Source(title:"同名",url:URL(string:"https://a.example/docs/1" )).key != Source(title:"同名",url:URL(string:"https://a.example/docs/2")).key,"different document keys")
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
try testAnnotations(page:page,image:image)
let reader=PDFReader(frame:NSRect(x:30,y:50,width:850,height:700))
reader.open(pdf,location:"第 \(number) 页",quote:text)
reader.window.contentView?.layoutSubtreeIfNeeded()
let selected=PDFExcerpt.selection(in:reader.view)
if let selection=reader.view.currentSelection {
    check(selected?.page==number && selected?.quote==text && selected?.source.url==pdf.documentURL,"PDFKit selection restored with source and page")
    let box=reader.view.convert(selection.bounds(for:page),from:page).standardized.insetBy(dx:-8,dy:-8)
    let native=PDFExcerpt.textScope(box,in:reader.view)
    check(native?.quote.contains(text)==true && native?.location=="第 \(number) 页","PDF region uses original text and page before OCR")
    guard let crop=PDFExcerpt.region(box,in:reader.view),let image=crop.image else { fatalError("No crop") }
    let recognized=try Source.recognize(image)
    print("Region OCR:",recognized)
    check(crop.page==number && recognized.uppercased().contains("WHYBOARD"),"PDF selection crop OCR without screen capture permission")
    if var combined=native,let area=crop.cropInView {
        combined.crop=ReadingCrop(image,in:reader.window.convertToScreen(reader.view.convert(area,to:nil)))
        let sent=combined.request("识别",history:[],attach:true)["request"] as! Object
        check(reader.view.visibleRect.contains(area) && box.contains(area) && sent["cropPng"] is String && (sent["lines"] as? [String])?.isEmpty==true,"explicit PDF image stays inside visible selection without unchecked text hints")
        let plain=combined.request("概括",history:[])["request"] as! Object
        check(plain["cropPng"]==nil && (plain["lines"] as? [String])==native?.lines.map(\.text),"PDF keeps its text layer for text-only requests")
        combined.reviewed=true
        let corrected=combined.request("核对",history:[],attach:true)["request"] as! Object
        check(corrected["cropPng"] is String && (corrected["lines"] as? [String])==native?.lines.map(\.text),"explicit image can include reviewed PDF text")
    }
}else if Source.page(for:text,in:pdf) != nil { fatalError("PDF selection not restored") }
reader.open(pdf,location:"第 2 页")
check(reader.view.currentSelection?.string?.isEmpty != false,"stale selection cleared on page change")
reader.window.close()
check(Source.pageNumber("第 2 章 1 节")==nil && Source.pageNumber("第 0 页")==nil,"chapter numbers are not page numbers")
let webPDF=Source(title:"PDF",url:URL(string:"https://example.org/text.pdf#page=7"))
check(webPDF.key=="https://example.org/text.pdf" && webPDF.info["loc"] as? String=="第 7 页","web PDF page separate from document identity")
let webBase="https://example.org/book.PDF?edition=2&lang=zh"
let pages=[2,7].map{n -> Object in
    let source=Source(title:"跨页引用",url:URL(string:"\(webBase)#page=\(n)&zoom=125"))
    var info=source.info;info["quote"]="原文 \(n)";return info
}
check(pages.allSatisfy{$0["key"] as? String==webBase},"two web PDF pages share one source key")
check(Source(title:"PDF",url:URL(string:webBase+"#zoom=90&page=3")).info["loc"] as? String=="第 3 页","PDF page after zoom parameter")
final class Smoke:NSObject,WKScriptMessageHandlerWithReply,WKNavigationDelegate {
    var view:WKWebView!
    var restored=false
    var opened=[String]()
    func start(){
        let config=WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"reader")
        view=WKWebView(frame:NSRect(x:0,y:0,width:406,height:740),configuration:config)
        view.navigationDelegate=self
        let url=URL(fileURLWithPath:args[1]).standardizedFileURL
        view.loadFileURL(url,allowingReadAccessTo:url.deletingLastPathComponent())
    }
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage,replyHandler reply:@escaping Reply){
        let input=message.body as! Object
        switch input["action"] as! String {
        case "load":reply(["data":try! store.read(),"keys":3,"trusted":false,"port":3188,"desktop":true],nil)
        case "save":try! store.save(input["data"] as! Object);reply(true,nil)
        case "open":opened.append(input["url"] as! String);reply(true,nil)
        case "return","document":reply(true,nil)
        default:fatalError("Unexpected operation: \(input.keys)")
        }
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        let script=restored ? """
        for(let i=0;i<100 && !document.querySelector('nav button');i++)await new Promise(r=>setTimeout(r,10));
        const saved=(await window.webkit.messageHandlers.reader.postMessage({action:'load'})).data;
        const fast=saved.documents.find(d=>d.key==='excerpt:quick');
        if(fast.entries.map(e=>e.kind).join(',')!=='note,question' || fast.entries.some(e=>e.ai || e.resolved || e.image || e.answer || e.quote!=='识别文字'))throw Error('wrong quick records');
        const clips=saved.documents.filter(d=>d.key.startsWith('excerpt:') && d!==fast);
        if(clips.length!==2 || clips[0].entries.length!==1 || clips[1].entries.length!==2 || clips[0].entries[0].ai!=='屏幕旁批' || clips.some(d=>d.entries.some(e=>e.image || e.resolved || e.kind!=='chat')))throw Error('overlay record isolation');
        const books=saved.documents.filter(d=>d.key===webBase);
        if(books.length!==1 || books[0].entries.length!==2)throw Error('wrong PDF grouping');
        window.readerEvent('source',{key:webBase,url:webBase,title:'跨页引用'});
        document.querySelector('[data-tab=note]').click();
        for(const [index,page] of [7,2].entries()){
          const expected=webBase+'#page='+page+'&zoom=125';
          const entry=books[0].entries[1-index];
          if(entry.loc!=='第 '+page+' 页' || exportEntry(entry,books[0]).link!==expected)throw Error('wrong exported page');
          document.querySelectorAll('[data-act=source]')[index].click();
          if(!document.querySelector('dialog').innerText.includes(expected))throw Error('wrong preview');
          document.querySelector('#reopen').click();
        }
        await window.webkit.messageHandlers.reader.postMessage({action:'load'});
        const owner=saved.documents.find(d=>d.key===file);
        return owner.entries.map(e=>[e.kind,e.quote,e.loc,e.answer,e.resolved]);
        """ : """
        for(let i=0;i<100 && !document.querySelector('nav button');i++)await new Promise(r=>setTimeout(r,10));
        if(!document.querySelector('nav button'))throw Error(document.body.innerText);
        document.querySelector('#pair').click();
        if(document.querySelector('#port') || !document.querySelector('dialog').innerText.includes('工作台'))throw Error('browser mode');
        document.querySelector('#close').click();
        const capture={title:'同名资料',image:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',quote:'识别文字',loc:'第 2 页'};
        window.readerEvent('source',capture);
        if(!document.querySelector('dialog').open)throw Error('unconfirmed document');
        document.querySelector('#create').click();
        if(document.querySelector('#keep').checked || document.querySelector('#image').hidden)throw Error('image consent');
        for(const retain of [false,true]){
          if(retain){window.readerEvent('source',capture);document.querySelector('[data-doc]').click();}
          document.querySelector('#keep').checked=retain;
          const button=document.querySelector('#note');button.click();
          while(button.disabled)await new Promise(r=>setTimeout(r,10));
        }
        const state=(await window.webkit.messageHandlers.reader.postMessage({action:'load'})).data;
        const entries=state.documents.find(d=>d.title===capture.title).entries;
        if(entries[0].image || entries[1].image!==capture.image || entries.some(e=>e.quote!==capture.quote || e.loc!==capture.loc))throw Error('image retention');
        for(const kind of ['note','question'])await saveAnnotation({...capture,kind,session:'quick',text:'我的摘录',ai:'不应包含'});
        for(const session of ['first','first','second'])await saveAnnotation({...capture,session,text:'标出重点',ai:'屏幕旁批'});
        for(const source of pages){
          window.readerEvent('source',source);
          const button=document.querySelector('#note');button.click();
          while(button.disabled)await new Promise(r=>setTimeout(r,10));
        }
        for(let i=0;i<4;i++){
          window.readerEvent('source',{title:'阅读测试',key:file,url:file,quote:excerpt,loc:locationText});
          const field=document.querySelector('#draft');field.value=i===3?'我的理解':'问题 '+i;field.dispatchEvent(new Event('input'));
          const button=document.querySelector(i===3?'#note':'#record');button.click();
          while(button.disabled)await new Promise(r=>setTimeout(r,10));
        }
        document.querySelector('[data-tab=question]').click();
        document.querySelector('[data-act=detail]').click();
        const answer=document.querySelector('#answer');answer.value='我的解答 $x^2$';answer.dispatchEvent(new Event('input'));
        document.querySelector('#saveAnswer').click();
        await window.webkit.messageHandlers.reader.postMessage({action:'load'});
        return !!document.querySelector('.katex');
        """
        webView.callAsyncJavaScript(script,arguments:["file":pdf.documentURL!.absoluteString,"excerpt":text,"locationText":"第 \(number) 页","pages":pages,"webBase":webBase],in:nil,in:.page){ result in
            switch result {
            case .failure(let error):fatalError("WKWebView: \((error as NSError).userInfo)")
            case .success(let value):
                if !self.restored {
                    check(value as? Bool == true,"native WKWebView + offline KaTeX, desktop pairing UI, ambiguous sources and opt-in image retention")
                    self.restored=true;self.start()
                }else{
                    print("PASS inline annotation history persists per selection without images, automatic review or solved status")
                    check(self.opened==[7,2].map{webBase+"#page=\($0)&zoom=125"},"after restart, preview, export and Open Original resolve pages 7 and 2 independently")
                    let rows=value as! [[Any]]
                    check(rows.compactMap{$0[0] as? String} == ["question","question","question","note"],"three questions and one note after recreating WKWebView and reopening disk store")
                    check(rows.allSatisfy{$0[1] as? String==text && $0[2] as? String=="第 \(number) 页" && $0[4] as? Bool==false},"quotes, page, unresolved status retained")
                    check(rows[2][3] as? String=="我的解答 $x^2$" && rows[0][3] as? String=="","independent personal draft and blank question")
                    try! FileManager.default.removeItem(at:root)
                    exit(0)
                }
            }
        }
    }
}
let smoke=Smoke()
smoke.start()
DispatchQueue.main.asyncAfter(deadline:.now()+30){fatalError("WebKit timed out")}
app.run()

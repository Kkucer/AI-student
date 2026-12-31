import AppKit
import WebKit

// Compiled only into a temporary copy of the workbench. No user store or model requests.
@MainActor func testCompanion(main:WKWebView,origin:URL,pair:@escaping()->WKWebView?,fail:@escaping(String)->Void){
    let link=LocalLink()
    let title="伴读联调测试"
    // Simulate an older clip whose link still contains the first page seen.
    let clip:Object=["id":UUID().uuidString,"kind":"question","text":"点积的方差如何变化？","quote":"QK","loc":"第 4 页","source":"伴读测试论文","link":"https://example.org/paper.pdf#page=1","answer":"","ai":"","resolved":false]
    func open(_ url:URL)async throws {
        let target=try await NSWorkspace.shared.open([url],withApplicationAt:Bundle.main.bundleURL,configuration:.init())
        precondition(target.processIdentifier==getpid())
    }
    func send(_ payload:Object)async throws {
        let _:Void=try await withCheckedThrowingContinuation{ done in
            link.send(payload){_,error in
                if let error {done.resume(throwing:NSError(domain:error,code:1))}
                else {done.resume()}
            }
        }
    }
    func wait(_ page:WKWebView,_ body:String)async throws {
        for _ in 0..<120 {
            if !page.isLoading,let ok=try? await page.evaluateJavaScript(body) as? Bool,ok {return}
            try await Task.sleep(nanoseconds:80_000_000)
        }
        let status=try? await page.evaluateJavaScript("JSON.stringify([location.href,document.visibilityState,window.testErrors,document.body.innerText.slice(-350),performance.getEntriesByType('resource').slice(-5).map(r=>r.name)])")
        throw NSError(domain:"Timeout: \(body), \(String(describing:status))",code:1)
    }
    Task { @MainActor in
        do {
            precondition(!main.configuration.websiteDataStore.isPersistent)
            let url:URL = try await withCheckedThrowingContinuation{ done in
                do {try link.begin(port:origin.port!){url in
                    if let url {done.resume(returning:url)} else {done.resume(throwing:CocoaError(.fileNoSuchFile))}
                }}catch{done.resume(throwing:error)}
            }
            try await open(URL(string:"\(origin)/companion#port=12345&token=\(String(repeating:"0",count:64))")!)
            precondition(pair()==nil)
            let helper=Process(), pipe=Pipe()
            helper.executableURL=Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Whyboard 伴读.app/Contents/MacOS/Reader")
            helper.standardInput=pipe
            try helper.run()
            pipe.fileHandleForWriting.write(Data(url.fragment!.utf8));try pipe.fileHandleForWriting.close()
            for _ in 0..<50 where pair()==nil {try await Task.sleep(nanoseconds:50_000_000)}
            guard let page=pair(),page.window==nil else {return fail("Missing private reader session")}
            try await wait(page,"document.querySelector('.wb-pair h1')?.textContent==='已连接桌面伴读'")
            print("PASS authenticated helper connects without a window or confirmation, rejects wrong host and URL")
            // Stub only the paid request, after it traverses the actual socket and pairing page.
            _=try await page.evaluateJavaScript("""
              window.fetch=async (url,options)=>{
                const input=JSON.parse(options.body);
                if(input.mode==='note'){
                  if(input.topic!=='缩放点积' || /"(lines|history|cropPng|quote)"/.test(options.body))throw Error('unexpected note data');
                  const match=input.recent.findIndex(n=>n.title==='缩放点积')+1;
                  return Response.json({kind:'readingNote',match,title:'缩放点积',subject:'计算机',heading:match?'缩放后':'方差',body:match?'方差回到一。':'缩放控制方差。'});
                }
                if(url==='/api/whyboard' && input.action==='start'){
                  if(input.atlasTopics || input.memory || options.headers['X-Whyboard-Lesson']!=='split' || options.headers.Accept!=='application/x-ndjson')throw Error('expected a standalone streamed lesson');
                  window.lessonCount=(window.lessonCount||0)+1;
                  const [source]=input.materials;
                  if(input.materials.length===2 && source.text==='再除以标准差' && input.materials[1].text.includes('当前屏幕的第二行是缩放。') && !options.body.includes('先算点积')){
                    return Response.json({kind:'concept',plan:{id:'reader-screen',title:'缩放',question:input.question,source:'model',subject:'数学',suggestions:[],links:[],prerequisites:[],sections:[{id:'b',title:'缩放',body:'除以标准差。'}]}});
                  }
                  if(input.source!=='model' || input.mode!=='auto' || input.materials.length!==1)throw Error('unexpected lesson');
                  const plan={id:'reader-test-'+window.lessonCount,title:'伴读生成的讲解',question:input.question,source:'model',subject:'数学',suggestions:['为什么？'],links:['点积']};
                  if(source.image?.startsWith('data:image/png;base64,iVBOR') && !source.text)return Response.json({kind:'concept',plan:{...plan,prerequisites:[],sections:[{id:'a',title:'积分',body:'积分是一种累加。'}]}});
                  if(source.text!=='先算点积\\n再除以标准差'||source.image)throw Error('unexpected source');
                  return Response.json({kind:'derivation',plan:{...plan,answer:'点积之后再计算标准差。',steps:[]}});
                }
                if(input.cropPng?.startsWith('iVBORw0KGgo') && !input.lines.length && input.mode==='annotate'){
                  return Response.json({kind:'annotation',style:'underline',lines:[],regions:[{left:10,top:20,right:980,bottom:980}],latex:String.raw`\\int_0^1 x^2\\,dx`,message:'上限为 1。'});
                }
                if(input.question==='从第二问继续'){
                  if(input.mode!=='annotate' || input.screen || input.cropPng || input.lines.join('')!=='先算点积\\n再除以标准差' ||
                    input.history.map(t=>t.role+':'+t.content).join('|')!=='user:高亮关键步骤|assistant:缩放控制方差。|user:为什么这样做？|assistant:缩放控制方差。')throw Error('unexpected history context');
                  return Response.json({kind:'annotation',style:'none',lines:[],message:'从第二问接着解释。'});
                }
                if(url!=='/api/whyboard'||input.action!=='reading'||input.mode!=='annotate'||input.lines.join('|')!=='先算点积|再除以标准差')throw Error('unexpected request');
                const knowledge={match:input.topics.findIndex(n=>n.includes('缩放点积'))+1,title:'缩放点积',subject:'计算机'};
                if(input.screen===true && !input.cropPng)return Response.json({kind:'annotation',style:'none',lines:[2],message:'当前屏幕的第二行是缩放。',knowledge});
                const extra=input.question.includes('画') ? {steps:['点积后方差变大。','除以标准差，方差回到 1。'],diagram:{points:[{x:5,y:50,label:'点积'},{x:95,y:50,label:'缩放'}],edges:[{from:1,to:2,arrow:true}]}} : {};
                return Response.json({kind:'annotation',style:'highlight',lines:[2],message:'缩放控制方差。',knowledge,...extra});
              };true
            """)
            // Keep this socket test offscreen while it awaits replies. Keyboard focus
            // and visible panels are exercised separately in AnnotationsTest.
            let bar=ReadingBar(monitorMovement:false)
            let journal=LocalStore(directory:FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
            defer {try? FileManager.default.removeItem(at:journal.directory)}
            bar.recall={try journal.entries()};bar.save={try! journal.record($0);$1(true)}
            var replyCount=0
            bar.connected=true;bar.send={request,reply in link.send(request){value,error in
                if let error {print("Mock response error:",error)}
                replyCount+=1;reply(value,error)
            }}
            let lines=[Source.Line(text:"先算点积",rect:CGRect(x:160,y:385,width:120,height:18)),Source.Line(text:"再除以标准差",rect:CGRect(x:160,y:355,width:140,height:18))]
            bar.select(ReadingScope(source:Source(title:title,url:nil),location:"",lines:lines),on:NSScreen.main!)
            bar.bar.orderOut(nil);bar.layer.orderOut(nil)
            for (index,question) in ["高亮关键步骤","为什么这样做？","画个示意图讲一讲"].enumerated(){
                bar.field.stringValue=question
                _=bar.field.sendAction(bar.field.action,to:bar.field.target)
                for _ in 0..<80 where replyCount<=index {try await Task.sleep(nanoseconds:50_000_000)}
                guard replyCount==index+1,bar.field.stringValue.isEmpty,bar.canvas.answer?.targets==[lines[1].rect],bar.canvas.answer?.style == .highlight,bar.layer.isVisible==(index==0),bar.showingAnswer else {return fail("Unexpected answer or drawing on turn \(index+1), received \(replyCount) replies")}
            }
            precondition(bar.canvas.answer?.steps.count==2 && bar.canvas.answer?.diagram?.edges.first?.arrow==true)
            print("PASS free-form follow-up returned a two-step lesson with a diagram through WebKit")
            try await wait(page,"Object.keys(localStorage).filter(k=>k.startsWith('whyboard:memory:v1:event:')).length===1 && !localStorage.getItem('whyboard:companion:v1')")
            print("PASS three related questions create one knowledge point and no note")
            // Synthetic pixels exercise a large crop without capturing the desktop.
            let surface=CGContext(data:nil,width:600,height:280,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
            arc4random_buf(surface.data!,surface.bytesPerRow*surface.height)
            let crop=ReadingCrop(surface.makeImage()!,in:CGRect(x:80,y:250,width:300,height:100))!
            precondition(crop.png.utf8.count>400_000 && crop.png.utf8.count<=760_000)
            bar.select(ReadingScope(source:Source(title:title,url:nil),location:"",lines:[],crop:crop),on:NSScreen.main!)
            bar.bar.orderOut(nil);bar.layer.orderOut(nil)
            bar.attachment.performClick(nil);bar.field.stringValue="只识别公式";bar.ask()
            for _ in 0..<80 where replyCount<4 {try await Task.sleep(nanoseconds:50_000_000)}
            guard replyCount==4,bar.canvas.answer?.latex==#"\int_0^1 x^2\,dx"#,bar.showingAnswer,!bar.layer.isVisible else {return fail("Missing formula or unwanted drawing after image-only question")}
            print("PASS crop crosses the paired WebKit socket, returns the original LaTeX and no synthetic text rows")
            // WebKit pauses the first streamed page's animation frame if another
            // workbench window entirely covers this test window.
            main.window?.collectionBehavior.insert(.moveToActiveSpace)
            NSApp.activate(ignoringOtherApps:true)
            main.window?.makeKeyAndOrderFront(nil)
            main.window?.orderFrontRegardless()
            try await wait(main,"document.querySelector('#wb-question-input')?.value==='' && !!document.querySelector('.wf-compact > button:enabled')")
            _=try await main.evaluateJavaScript("""
              window.testErrors=[];
              const originalFetch=window.fetch;
              window.fetch=async (url,options)=>{
                if(url!=='/api/whyboard')return originalFetch(url,options);
                const input=JSON.parse(options.body);
                if(input.action!=='prepare' || input.stage!=='atlas' || input.memory || input.materials || input.atlasTopics.some(n=>n.summary))throw Error('unexpected companion support request');
                window.supportCount=(window.supportCount||0)+1;
                return Response.json({kind:'prepared',stage:'atlas',planId:input.planId,subject:'数学',
                  atlas:{topicId:'atlas-'+input.planId,title:'伴读生成的讲解',parentIds:[],dependentIds:[],relatedIds:[],mergedIds:[]},
                  support:{prerequisiteNotes:[],suggestions:['怎样检验？'],links:['数学']}});
              };
              window.addEventListener('error',e=>testErrors.push(e.message));
              window.addEventListener('unhandledrejection',e=>testErrors.push(String(e.reason)));
              window.setQuestion=value=>{
                const field=document.querySelector('#wb-question-input');
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,value);
                field.dispatchEvent(new Event('input',{bubbles:true}));
              };
              setQuestion('还没有写完的题目');true
            """)
            try await wait(main,"sessionStorage.getItem('whyboard:question-draft:v1')==='还没有写完的题目'")
            bar.select(ReadingScope(source:Source(title:title,url:nil),location:"",lines:lines),on:NSScreen.main!)
            bar.bar.orderOut(nil);bar.field.stringValue="";bar.sendLesson();bar.sendLesson()
            bar.select(ReadingScope(source:Source(title:title,url:nil),location:"",lines:[],crop:crop),on:NSScreen.main!)
            bar.bar.orderOut(nil);bar.field.stringValue="新的草稿"
            try await wait(main,"!!document.querySelector('.wb-reader-notice a[href*=session]')")
            for _ in 0..<80 where bar.generating {try await Task.sleep(nanoseconds:50_000_000)}
            precondition(!bar.generating && replyCount==5 && bar.field.stringValue=="新的草稿")
            _=try await main.evaluateJavaScript("window.dispatchEvent(new Event('whyboard-activated'))")
            try await wait(main,"sessionStorage.getItem('whyboard:question-draft:v1')==='还没有写完的题目' && !!document.querySelector('.wb-reader-notice') && location.search===''")
            _=try await main.evaluateJavaScript("setQuestion('');true")
            try await wait(main,"!sessionStorage.getItem('whyboard:question-draft:v1') && document.querySelector('#wb-question-input')?.value===''")
            _=try await main.evaluateJavaScript("window.dispatchEvent(new Event('whyboard-activated'))")
            try await wait(main,"document.querySelector('.cx-reading')?.innerText.includes('点积之后再计算标准差') && !document.querySelector('.wb-reader-notice')")
            bar.sendLesson();precondition(!bar.generating && replyCount==5)
            bar.attachment.performClick(nil);bar.sendLesson()
            try await wait(main,"!!document.querySelector('.wb-reader-notice a[href*=concept]')")
            for _ in 0..<80 where bar.generating {try await Task.sleep(nanoseconds:50_000_000)}
            precondition(!bar.generating && replyCount==6 && bar.field.stringValue.isEmpty && bar.attachment.state == .off)
            _=try await main.evaluateJavaScript("window.dispatchEvent(new Event('whyboard-activated'))")
            try await wait(main,"location.search.includes('session=') && !JSON.stringify(localStorage).includes('data:image/png')")
            _=try await main.evaluateJavaScript("document.querySelector('.wb-reader-notice a').click()")
            try await wait(main,"document.querySelector('.cx-reading')?.innerText.includes('积分是一种累加') && !document.querySelector('.wb-reader-notice')")
            try await wait(main,"window.supportCount===2 && !document.querySelector('.wg-atlas-status')")
            print("PASS background lessons saved once, idle return opens them, active lecture preserved, explicit crop not persisted")
            bar.clear();bar.field.stringValue="第二行做了什么？"
            let display=NSScreen.main!,bounds=display.frame
            bar.prepareScope={ [weak bar] question,purpose in
                bar?.readForQuestion(question,on:display,purpose:purpose){ (ReadingScope.screenText(lines,question:question,in:bounds),nil) }
            }
            bar.ask();bar.ask()
            for _ in 0..<80 where replyCount<7 {try await Task.sleep(nanoseconds:50_000_000)}
            guard replyCount==7,bar.canvas.answer?.message=="当前屏幕的第二行是缩放。",bar.showingAnswer,!bar.layer.isVisible else {return fail("Screen text did not cross the paired socket exactly once")}
            print("PASS one Enter sends screen OCR through the paired WebKit socket without a picture")
            bar.toggleAnswer();bar.sendLesson()
            try await wait(main,"document.querySelector('.wb-reader-notice a[href*=concept]')?.innerText.includes('缩放')")
            guard bar.collapsed else {return fail("Saving a screen answer reopened it")}
            print("PASS folded screen answer becomes a lesson with just its referenced line and question")
            bar.saveNote();bar.saveNote()
            try await wait(main,"JSON.parse(localStorage.getItem('whyboard:companion:v1')).notes[0].parts.length===1")
            try await send(["op":"note","id":UUID().uuidString,"topic":"缩放点积","question":"缩放后呢？","answer":"方差回到一。"])
            try await open(origin.appendingPathComponent("library"))
            try await wait(main,"location.pathname==='/library' && [...document.querySelectorAll('.bk-note-row')].filter(n=>n.innerText.includes('缩放点积')).length===1")
            _=try await main.evaluateJavaScript("[...document.querySelectorAll('.bk-note-row')].find(n=>n.innerText.includes('缩放点积')).click()")
            try await wait(main,"document.querySelector('.bk-document')?.innerText.includes('缩放控制方差。') && document.querySelector('.bk-document')?.innerText.includes('方差回到一。')")
            print("PASS note button saves once and next turn appends to the same notebook in the main library")
            let saved=try journal.entries(),before=replyCount
            guard let selected=saved.firstIndex(where:{$0.question=="为什么这样做？"}) else {return fail("Missing history turn")}
            bar.browse(selected+1);bar.field.stringValue="从第二问继续";bar.ask()
            for _ in 0..<80 where replyCount==before {try await Task.sleep(nanoseconds:50_000_000)}
            let resumed=try journal.entries()
            guard replyCount==before+1,bar.recallIndex==0,resumed.first?.parent==saved[selected].id,resumed.first?.explanation=="从第二问接着解释。" else {return fail("Unexpected paired history reply")}
            print("PASS paired WebKit history follow-up resumes a saved turn without later messages, current screen text or images")
            bar.hide()
            print("PASS native input → hidden paired WebKit → mock model → highlight only on explicit first turn")
            try await send(["op":"save","records":[clip],"title":title,"subject":"数学","graph":false,"concepts":"方差"])
            try await open(origin.appendingPathComponent("library"))
            try await wait(main,"location.pathname==='/library' && document.body.innerText.includes('\(title)')")
            print("PASS main window shows note saved through pairing window")
            _=try await main.evaluateJavaScript("document.querySelector('.bk-note-row').click()")
            try await wait(main,"!!document.querySelector('.bk-document a[href^=\\\"/learn?topic=\\\"]')")
            try await wait(main,"[...document.querySelectorAll('.bk-document a')].some(a=>a.href==='https://example.org/paper.pdf#page=4')")
            print("PASS existing note restores record page 4 instead of initial page 1")
            _=try await main.evaluateJavaScript("document.querySelector('.bk-document a[href^=\\\"/learn?topic=\\\"]').click()")
            try await wait(main,"document.querySelector('#wb-question-input')?.value === '\(title)'")
            print("PASS note outside atlas opens learning with title only")
            try await send(["op":"join","records":[clip],"title":title])
            try await open(URL(string:"/map?view=review",relativeTo:origin)!.absoluteURL)
            try await wait(main,"location.search==='?view=review' && document.body.innerText.includes('\(title)')")
            _=try await main.evaluateJavaScript("[...document.querySelectorAll('.rv-queue li button')].find(b=>b.innerText.includes('\(title)')).click()")
            try await wait(main,"document.querySelector('.reading-review')?.innerText.includes('点积的方差如何变化？')")
            try await wait(main,"document.querySelector('.reading-review a')?.href==='https://example.org/paper.pdf#page=4'")
            print("PASS existing daily review restores record page 4")
            try await send(["op":"remove","id":clip["id"]!])
            try await wait(main,"!document.querySelector('.reading-review') && JSON.parse(localStorage.getItem('whyboard:companion:v1')).notes.length===2")
            print("PASS daily review opened in main window, unlink preserved note")
            try await open(origin.appendingPathComponent("settings"))
            try await wait(main,"location.pathname==='/settings' && !!document.querySelector('nav')")
            try await send(["op":"catalog"])
            print("PASS settings navigation keeps companion connected")
            link.disconnect();NSApp.terminate(nil)
        }catch{fail(String(describing:error))}
    }
}

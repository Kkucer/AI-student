import AppKit
import PDFKit
import WebKit

private final class DocumentWindow:NSWindow {
    var received:NSEvent?
    override func sendEvent(_ event:NSEvent){if event.type == .leftMouseDown {received=event}else{super.sendEvent(event)}}
}

private func testDocumentClick(on display:NSScreen){
    let bar=ReadingBar()
    bar.show(on:display,focus:false)
    bar.recall={ [LocalStore.Entry(source:"PDF",question:"例题",quote:"",answer:"",explanation:"解答",timestamp:1)] }
    bar.browse(1)
    check(bar.recallIndex==0,"document click test starts with expanded history")
    let rect=CGRect(x:display.visibleFrame.midX-50,y:display.visibleFrame.minY+20,width:100,height:60)
    let document=DocumentWindow(contentRect:rect,styleMask:.borderless,backing:.buffered,defer:false)
    document.orderFrontRegardless()
    defer {document.orderOut(nil);bar.hide()}
    let click=NSEvent.mouseEvent(with:.leftMouseDown,location:CGPoint(x:30,y:20),modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:document.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:1)!
    NSApp.sendEvent(click)
    check(!bar.bubble.isVisible && bar.bar.isVisible && bar.recallIndex==0 && bar.historyView?.isHidden==true && bar.bar.frame.height==78 && document.received === click,"the local monitor collapses history, keeps the follow-up input and delivers the original document click")
}

private func testHistoryFollowUp(on display:NSScreen,live:ReadingScope)throws {
    let directory=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let journal=LocalStore(directory:directory)
    let bar=ReadingBar(monitorMovement:false)
    defer {bar.hide();try? FileManager.default.removeItem(at:directory)}
    let key="https://example.org/private.pdf"
    for (session,q,a) in [("math","顶点在哪？","顶点在原点。"),("other","不相关的问题","另一段的内容"),("math","为什么？","平方非负。"),("math","后来的问题","另一个分支")] {
        try journal.record(["key":key,"title":"测试","loc":"第 1 页","session":session,"text":q,"ai":a,"quote":"y=x²","latex":"y=x²"])
    }
    bar.recall={try journal.entries()};bar.save={try! journal.record($0);$1(true)}
    bar.connected=true;bar.embedded=true
    bar.prepareScope={_,_ in fatalError("Historical follow-up tried to read the screen")}
    var requests=[Object](),reply:Reply?
    bar.send={requests.append($0["request"] as! Object);reply=$1}
    bar.select(live,on:display);bar.attachment.performClick(nil);bar.field.stringValue="正在看的材料草稿"
    bar.browse(1);bar.browse(1)
    let editor=bar.field.currentEditor() as! NSTextView
    check(bar.recallIndex==1 && editor.string.isEmpty && requests.isEmpty,"opening an older question isolates the live draft and sends nothing")
    editor.insertText("那最小值呢？",replacementRange:NSRange(location:0,length:0))
    bar.browse(1);check(bar.field.stringValue.isEmpty,"each history record has its own draft")
    bar.browse(-1);check(bar.field.stringValue=="那最小值呢？","browsing back restores the unsent follow-up")
    bar.collapseIfOutside(CGPoint(x:bar.bar.frame.minX-2,y:bar.bar.frame.midY))
    editor.doCommand(by:#selector(NSResponder.insertNewline(_:)));bar.ask()
    let first=requests.first ?? [:]
    check(requests.count==1 && first["question"] as? String=="那最小值呢？" && first["lines"] as? [String]==["y=x²"] && Set(first.keys)==["mode","question","lines","history"],"Return sends just the historical text once without the live attachment or URL")
    let turns=first["history"] as! [[String:String]]
    check(turns.compactMap{$0["content"]}==["顶点在哪？","顶点在原点。","为什么？","平方非负。"] && turns.compactMap{$0["role"]}==["user","assistant","user","assistant"],"legacy sessions resume at the selected turn without future or unrelated messages")
    reply?(nil,"连接失败")
    check(bar.recallIndex==1 && bar.field.stringValue=="那最小值呢？" && !bar.processing,"failed follow-up keeps the selected turn and draft for manual retry")
    bar.ask()
    let result:Object=["kind":"annotation","style":"none","lines":[Int](),"message":"最小值为零。","steps":["令 x=0。"]]
    reply?(result,nil)
    check(bar.field.stringValue.isEmpty && bar.historyView?.isHidden==false && bar.recallIndex==0 && !bar.layer.isVisible,"the follow-up becomes the active record without drawing on today's screen")
    bar.field.stringValue="再解释一次";bar.ask()
    let second=(requests.last?["history"] as? [[String:String]])?.compactMap{$0["content"]}
    check(second?.count==6 && second?.last=="最小值为零。\n1. 令 x=0。","next follow-up includes the answer and all its steps")
    bar.field.stringValue="正在输入的新追问";reply?(result,nil)
    check(bar.field.stringValue=="正在输入的新追问","a late reply preserves the next unsent follow-up")
    bar.escape()
    check(bar.current?.id==live.id && bar.attachment.state == .on && bar.field.stringValue=="正在看的材料草稿","Escape restores the original selection, consent and draft")
    let saved=try LocalStore(directory:directory).entries()
    let restored=saved[0].conversation(in:saved).compactMap{$0["content"] as? String}
    check(saved.count==6 && restored.count==8 && restored.first=="顶点在哪？" && !restored.contains("后来的问题") && saved[0].latex=="y=x²","reloading from disk follows the selected branch with its original formula")
    bar.browse(1);check(bar.field.stringValue=="正在输入的新追问","a historical draft survives returning to the live conversation")
    bar.field.stringValue="第五问";bar.ask();bar.escape();reply?(result,nil)
    let latest=try journal.entries(),recent=latest[0].conversation(in:latest)
    check(recent.count==8 && recent.first?["content"] as? String=="为什么？" && bar.recallIndex==nil && bar.field.stringValue=="正在看的材料草稿","four-turn limit and late history reply cannot overwrite the live session")
    try journal.record(["session":"screen","title":"当前屏幕","text":"上一步呢？","ai":"先求导。","quote":""])
    bar.browse(1);bar.field.stringValue="然后呢？";bar.ask()
    let screen=requests.last!
    check(screen["screen"]==nil && screen["cropPng"]==nil && (screen["history"] as? [Object])?.count==2 && (screen["lines"] as? [String])?.first?.contains("未保存原文")==true,"screen history uses just the saved exchange, without OCR or recapture")
    reply?(result,nil)
    let afterScreen=try journal.entries()
    check(afterScreen.first?.quote=="","a screen follow-up never persists a desktop transcript or a synthetic excerpt")
    bar.escape()
    try journal.record(["session":"other","text":"第十条","ai":"独立记录"])
    bar.browse(LocalStore.limit)
    check(bar.recallIndex==9,"the oldest retained exchange can be selected")
    bar.field.stringValue="追问最早一条";bar.ask()
    bar.collapseIfOutside(CGPoint(x:bar.bar.frame.minX-2,y:bar.bar.frame.midY));reply?(result,nil)
    check(bar.historyView?.isHidden==true && bar.recallIndex==0,"a late history reply respects an outside click while waiting")
    bar.toggleAnswer();bar.field.stringValue="再接着问";bar.ask()
    let context=requests.last?["history"] as? [Object],pruned=try journal.entries()
    check(pruned.count==10 && !pruned.contains{$0.question=="顶点在哪？"} && context?.first?["content"] as? String=="顶点在哪？" && context?.count==4,"the active conversation remembers an evicted parent without increasing disk retention")
    reply?(result,nil)
}

func testAnnotations(page:PDFPage,image:NSImage)throws {
    check(Handwriting.pen(20).fontName==(NSFont(name:"HanziPenSC-W3",size:20)?.fontName ?? "STKaitiSC-Regular"),"use fourth handwriting sample, HanziPen SC W3")
    check(Annotation.requestsInk("画出下划线") && !Annotation.requestsInk("不要标注，只解释") && !Annotation.requestsInk("解释这个式子") && !Annotation.requestsInk("解释高亮部分"),"only explicit mark requests draw on the original")
    check(Annotation.requestsWriting("别弹窗，直接在屏幕上写") && !Annotation.requestsInk("在原文旁边写下解释") && Annotation.prefersPanel("不要在屏幕上写") && Annotation.prefersPanel("只在对话框解释"),"handwriting, marking and a request to stay in the panel are distinct")
    check(Annotation.requestsWriting("在屏幕上加注释") && !Annotation.requestsWriting("不要加注释"),"recognize explicit screen notes and negation")
    let bar=ReadingBar(monitorMovement:false),display=NSScreen.main!
    func clickOutside(){bar.collapseIfOutside(CGPoint(x:bar.bar.frame.midX,y:bar.bar.frame.minY-1))}
    check(!bar.processing && !bar.hasUnsentContent,"idle reader can exit for an update")
    bar.field.stringValue="未发送"
    check(bar.hasUnsentContent,"unsent reader text prevents update exit")
    bar.field.stringValue=""
    let pageBounds=page.bounds(for:.mediaBox)
    let area=CGRect(x:60,y:36,width:960,height:960*pageBounds.height/pageBounds.width)
    let lines=try Source.lines(image.cgImage(forProposedRect:nil,context:nil,hints:nil)!,in:area)
    guard let index=lines.firstIndex(where:{$0.text.contains("配方")}) else {fatalError("missing target")}
    let scope=ReadingScope(source:Source(title:"PDF",url:page.document!.documentURL),location:"第 1 页",lines:lines)
    let mock:Object=["kind":"annotation","lines":[index+1],"style":"circle","message":"配方后写成 a(x − h)² + k，\n就能读出顶点 (h, k) 了。"]
    check(Annotation(mock,scope:scope)?.ink != .red && Annotation(mock.merging(["ink":"mint"]){_,new in new},scope:scope)?.ink == .mint,"non-red automatic ink and explicit color choice")
    check(Annotation(mock.merging(["lines":[0]]){_,new in new},scope:scope)==nil,"reject invalid model positions")
    check(Annotation(mock.merging(["lines":[1,1]]){_,new in new},scope:scope)==nil,"reject duplicate marks")
    var picked:CGRect?
    bar.choose(on:display){picked=$0}
    clickOutside()
    check(!bar.bubble.isVisible && bar.picking,"outside clicks leave the region picker active")
    check(bar.hasUnsentContent,"region selection prevents update exit")
    let overlay=bar.picker.window!
    check(!overlay.ignoresMouseEvents && bar.layer.ignoresMouseEvents,"region selection alone intercepts pointer events")
    check(overlay.frame==display.frame && bar.picker.bounds.size==display.frame.size && overlay.level == .screenSaver,"selection covers the entire display including the Dock strip")
    for (type,p) in [(NSEvent.EventType.leftMouseDown,CGPoint(x:220,y:180)),(.leftMouseDragged,CGPoint(x:80,y:0)),(.leftMouseUp,CGPoint(x:80,y:0))] {
        let event=NSEvent.mouseEvent(with:type,location:p,modifierFlags:[],timestamp:0,windowNumber:overlay.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:1)!
        switch type {case .leftMouseDown:bar.picker.mouseDown(with:event);case .leftMouseDragged:bar.picker.mouseDragged(with:event);default:bar.picker.mouseUp(with:event)}
    }
    check(picked==CGRect(x:80+display.frame.minX,y:display.frame.minY,width:140,height:180) && !overlay.isVisible && bar.layer.ignoresMouseEvents && bar.layer.level == .floating,"bottom-edge reverse drag maps to native screen points and restores click-through")
    var request:Object?,stored:Object?,reply:Reply?,pair=false,sends=0
    bar.send={sends+=1;request=$0["request"] as? Object;reply=$1};bar.save={stored=$0;$1(true)};bar.connect={pair=true}
    let out=URL(fileURLWithPath:"build/test",isDirectory:true)
    try FileManager.default.createDirectory(at:out,withIntermediateDirectories:true)
    let root=bar.bar.contentView!
    func moveOrb(_ window:NSWindow,dx:CGFloat,dy:CGFloat){
        let start=window===bar.bubble ? CGPoint(x:19,y:19) : CGPoint(x:25,y:window.frame.height-25)
        let screenPoint=window.convertPoint(toScreen:start)
        for (type,part) in [(NSEvent.EventType.leftMouseDown,CGFloat(0)),(.leftMouseDragged,0.5),(.leftMouseDragged,1),(.leftMouseUp,1)] {
            let p=window.convertPoint(fromScreen:CGPoint(x:screenPoint.x+dx*part,y:screenPoint.y+dy*part))
            let event=NSEvent.mouseEvent(with:type,location:p,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:1)!
            window.sendEvent(event)
        }
    }
    func snapshot(_ name:String,transparency:Int=50)throws {
        until{!bar.animating}
        let root=bar.bubble.isVisible ? bar.bubble.contentView! : root
        root.layoutSubtreeIfNeeded();root.displayIfNeeded()
        let bitmap=root.bitmapImageRepForCachingDisplay(in:root.bounds)!
        root.cacheDisplay(in:root.bounds,to:bitmap)
        let w=bitmap.pixelsWide,h=bitmap.pixelsHigh
        let corners=[(1,1),(w-2,1),(1,h-2),(w-2,h-2)]
        check(corners.allSatisfy{bitmap.colorAt(x:$0.0,y:$0.1)!.alphaComponent==0},"transparent four corners: \(name)")
        if bar.bubble.isVisible {
            let background=bitmap.colorAt(x:w/2,y:h/8)!.usingColorSpace(.sRGB)!
            let lower=bitmap.colorAt(x:w/2,y:7*h/8)!.alphaComponent
            let opacity=1-CGFloat(transparency)/100
            check(abs(background.alphaComponent-opacity)<0.18 && abs(lower-opacity)<0.18 && bitmap.colorAt(x:w/2,y:h*3/8)!.alphaComponent>0.95,"adjustable disc with opaque W: \(name)")
            if transparency==100 {
                check(background.alphaComponent>0 && background.alphaComponent<0.02,"clear disc retains drag area")
            } else {
                check(min(background.redComponent,background.greenComponent,background.blueComponent)>0.98,"floating disc stays white in every theme: \(name)")
                if transparency==50 {
                    check(background.alphaComponent>lower+0.035,"glass highlight above W: \(name)")
                    func alpha(_ x:Int,_ y:Int)->CGFloat {bitmap.colorAt(x:w*x/100,y:h*y/100)!.alphaComponent}
                    check(alpha(28,15)>alpha(72,15)+0.15 && alpha(72,84)>alpha(28,84)+0.08,"two soft glass reflections: \(name)")
                    let edge=(0..<max(2,h/16)).map{bitmap.colorAt(x:w/2,y:$0)!.usingColorSpace(.sRGB)!}
                    check(edge.allSatisfy{$0.redComponent>0.98 && $0.alphaComponent<0.7},"borderless glass edge: \(name)")
                }
            }
        } else {
            check(bitmap.colorAt(x:w/2,y:h/2)!.alphaComponent==1,"opaque center: \(name)")
        }
        if name.hasPrefix("newyear-") {
            let diameter=bar.bubble.isVisible ? w : h
            let ink=bitmap.colorAt(x:diameter/2,y:diameter*2/5)!.usingColorSpace(.sRGB)!
            check(ink.redComponent>ink.blueComponent+0.2 && ink.greenComponent<0.4,"deep red W on the New Year theme: \(name)")
        }
        try bitmap.representation(using:.png,properties:[:])!.write(to:out.appendingPathComponent("annotation-\(name).png"))
    }
    bar.embedded=true;bar.show(on:display);try snapshot("idle")
    let rain=WorkspaceAppearance("appearance:rain:0")!,previousStyle=bar.bar.appearance
    bar.bar.appearance=rain.style;bar.apply(rain)
    try snapshot("rain-bar")
    bar.bar.appearance=previousStyle
    bar.apply(WorkspaceAppearance("appearance:newyear:0")!)
    try snapshot("newyear-bar")
    let ime=bar.field.currentEditor() as! NSTextView
    let insertion=NSRange(location:NSNotFound,length:0)
    func markPinyin(_ text:String,in editor:NSTextView){
        editor.setMarkedText(text,selectedRange:NSRange(location:text.utf16.count,length:0),replacementRange:insertion)
    }
    markPinyin("w",in:ime)
    try snapshot("pinyin-first")
    markPinyin("wei shen me",in:ime)
    try snapshot("pinyin")
    check(ime.hasMarkedText() && ime.string=="wei shen me" && bar.field.placeholderAttributedString?.string=="直接问当前屏幕","AppKit owns marked pinyin and the empty-field hint")
    bar.ask();bar.sendLesson();bar.escape();clickOutside()
    check(!pair && sends==0 && bar.bar.isVisible && ime.hasMarkedText(),"candidate composition cannot send, pair or fold the bar")
    ime.insertText("为什么",replacementRange:ime.markedRange())
    check(bar.field.stringValue=="为什么" && !ime.hasMarkedText() && sends==0,"committing Chinese candidates does not submit")
    try snapshot("pinyin-committed")
    ime.insertText("",replacementRange:NSRange(location:0,length:ime.string.utf16.count))
    markPinyin("pin",in:ime);ime.insertText("",replacementRange:ime.markedRange())
    try snapshot("pinyin-cancel")
    check(!ime.hasMarkedText() && bar.field.stringValue.isEmpty,"canceling composition returns to an empty editor")
    let buttons=bar.field.superview!.subviews.compactMap{$0 as? NSButton}
    let selectButton=buttons.first{$0.accessibilityHelp()?.contains("框选原文")==true}!
    let lessonButton=buttons.first{$0.accessibilityLabel()=="发送到 Whyboard"}!
    check(lessonButton.title.isEmpty && lessonButton.image != nil && lessonButton.frame.width==34 && bar.field.frame.width>=270,"envelope gives the question more room")
    check(selectButton.title.isEmpty && !selectButton.isHidden && !lessonButton.isHidden && bar.field.frame.maxX<lessonButton.frame.minX,"keep selection icon-only and show a separate Whyboard action before a question")
    let idleFrame=bar.bar.frame
    func hover(_ button:NSButton,_ entered:Bool){
        let event=NSEvent.enterExitEvent(with:entered ? .mouseEntered : .mouseExited,location:button.convert(.zero,to:nil),modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:button.window!.windowNumber,context:nil,eventNumber:1,trackingNumber:1,userData:nil)!
        if entered {button.mouseEntered(with:event)}else{button.mouseExited(with:event)}
    }
    func hintWindow(_ text:String)->NSWindow? {
        NSApp.windows.first{window in window.isVisible && window.ignoresMouseEvents && window.contentView?.subviews.contains{($0 as? NSTextField)?.stringValue.contains(text)==true}==true}
    }
    check(buttons.allSatisfy{$0.accessibilityHelp()?.isEmpty==false && $0.trackingAreas.contains{$0.options.contains(.activeAlways)}},"all icons track hover even while the reader is inactive")
    hover(lessonButton,true);hover(selectButton,true);hover(lessonButton,false)
    until{hintWindow("框选原文") != nil}
    let tip=hintWindow("框选原文")
    for palette in ["light","dark","pine","sky","newyear","ember","mint","rain"] {
        bar.apply(WorkspaceAppearance("appearance:\(palette):0")!)
        let color=tip?.contentView?.layer?.backgroundColor.flatMap{NSColor(cgColor:$0)?.usingColorSpace(.sRGB)}
        check((color?.brightnessComponent ?? 0)>0.85,"light hover hint in \(palette)")
    }
    bar.apply(WorkspaceAppearance("appearance:newyear:0")!)
    check(tip != nil && hintWindow("发送到 Whyboard")==nil && tip?.isKeyWindow==false && bar.field.currentEditor()===ime && sends==0,"only the latest hovered icon shows help, without stealing focus")
    hover(selectButton,false);check(tip?.isVisible==false,"hover help disappears on exit")
    let longQuestion="这里为什么要先把分子和分母同时除以最高次项？能不能用一个例子说明？"
    func replaceDraft(_ text:String,in editor:NSTextView){editor.insertText(text,replacementRange:NSRange(location:0,length:editor.string.utf16.count))}
    func returnKey(shift:Bool){
        let event=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:shift ? [.shift] : [],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:bar.bar.windowNumber,context:nil,characters:"\r",charactersIgnoringModifiers:"\r",isARepeat:false,keyCode:36)!
        bar.bar.sendEvent(event)
    }
    replaceDraft(longQuestion,in:ime);try snapshot("wrap")
    check(bar.bar.frame.maxY==idleFrame.maxY && bar.bar.frame.height>70 && lessonButton.convert(lessonButton.bounds,to:root).maxY==root.bounds.maxY-8,"long questions wrap down while the buttons stay in the first row")
    replaceDraft("第一问",in:ime);returnKey(shift:true);try snapshot("newline")
    check(ime.string=="第一问\n" && bar.bar.frame.height>50 && !pair && sends==0,"Shift-Return creates an empty line without submitting")
    replaceDraft("在这一步里面分母为什么不能直接",in:ime);markPinyin("qu xiao",in:ime)
    try snapshot("pinyin-wrap")
    check(ime.hasMarkedText() && bar.bar.frame.height>50 && sends==0,"in-progress pinyin can wrap without losing composition")
    ime.insertText("约掉",replacementRange:ime.markedRange())
    replaceDraft(String(repeating:"很长的一段话。",count:25)+"最后一句。",in:ime)
    try snapshot("wrap-limit")
    check(bar.bar.frame.height<=165 && ime.visibleRect.minY>0,"large drafts scroll to the last line within a bounded editor")
    replaceDraft("",in:ime)
    check(bar.bar.frame==idleFrame && ime.string.isEmpty,"deleting a long question restores the compact bar")
    var selecting=false;bar.selectRegion={selecting=true};selectButton.performClick(nil)
    check(selecting,"the selection icon starts the picker")
    let motion = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    bar.toggleBubble()
    for palette in ["light","dark","pine","sky","ember","mint","rain","newyear"] {
        bar.apply(WorkspaceAppearance("appearance:\(palette):0")!)
        try snapshot("\(palette)-floating")
    }
    check([nil,-1,101,"80"].allSatisfy{BubbleTransparency.read($0)==50},"invalid transparency falls back to 50 percent")
    for percent in [0,20,80,100,50] {
        bar.setBubbleTransparency(percent)
        bar.apply(WorkspaceAppearance("appearance:rain:0")!)
        try snapshot("glass-\(percent)",transparency:percent)
    }
    bar.apply(WorkspaceAppearance("appearance:newyear:0")!)
    // Measure just the red ink, independent of the glass and its contrast outline.
    func inkWidth(_ view:NSView)->CGFloat {
        let image=view.bitmapImageRepForCachingDisplay(in:view.bounds)!
        view.cacheDisplay(in:view.bounds,to:image)
        let columns=(0..<image.pixelsWide).filter{x in
            (0..<image.pixelsHigh).contains{y in
                let c=image.colorAt(x:x,y:y)!.usingColorSpace(.sRGB)!
                return (c.redComponent-c.greenComponent)*c.alphaComponent>0.18
            }
        }
        return CGFloat(columns.count)*view.bounds.width/CGFloat(image.pixelsWide)
    }
    let floating=bar.bubble.contentView as! NSButton
    let handle=buttons.first{$0.accessibilityLabel()?.contains("收起为悬浮")==true}!
    let smallInk=inkWidth(floating)
    check((20...22).contains(smallInk) && floating.bounds.width==38,"compact W leaves space inside the 38 point glass")
    hover(floating,true)
    check(inkWidth(floating)==smallInk,"hover keeps the floating W at its resting size")
    hover(floating,false)
    let draftWidth=bar.field.frame.width
    bar.toggleBubble()
    if motion {
        func revealWidth()->CGFloat {(root.layer?.mask as? CAShapeLayer)?.path?.boundingBox.width ?? root.bounds.width}
        check(bar.animating && revealWidth()==38,"open from the visible bounds of the floating W")
        check(inkWidth(handle)==smallInk,"first frame matches the floating W")
        until{revealWidth()>130}
        let partial=revealWidth()
        check(partial<500 && bar.field.frame.width==draftWidth && selectButton.alphaValue<1,"the editor keeps its full line width while the W expands")
        let mark=handle.convert(handle.bounds,to:root)
        check(mark.width==38 && mark.midX==25 && mark.midY==root.bounds.maxY-25,"the W stays centered on its original screen point")
        let partialInk=inkWidth(handle)
        bar.toggleBubble()
        check(revealWidth()==partial && inkWidth(handle)==partialInk,"reverse an unfinished reveal without jumping")
        until{!bar.animating}
        check(bar.bubble.isVisible && !bar.bar.isVisible,"reversed reveal returns to the floating mark")
        bar.toggleBubble()
        until{revealWidth()>380}
        let sendButton=buttons.first{$0.action == #selector(ReadingBar.ask)}!
        let trailing=sendButton.convert(sendButton.bounds,to:root).maxX
        check(sendButton.alphaValue==0 || trailing<=revealWidth()+1,"send button never appears sliced at the moving edge")
    }
    until{!bar.animating}
    let largeInk=inkWidth(handle)
    check((24...26).contains(largeInk) && largeInk>smallInk && handle.bounds.size==floating.bounds.size,"the W grows in place while its drag target stays fixed")
    check(bar.bar.frame==idleFrame && root.layer?.mask==nil && bar.field.alphaValue==1 && selectButton.alphaValue==1 && bar.field.currentEditor() != nil,"opening restores the full bar, focus and actions")
    bar.apply(WorkspaceAppearance("appearance:light:1")!)
    bar.toggleBubble();check(!bar.animating && bar.bubble.isVisible,"paused motion folds immediately")
    bar.toggleBubble();check(!bar.animating && bar.bar.isVisible,"paused motion opens immediately")
    bar.apply(WorkspaceAppearance("appearance:light:0")!)
    bar.field.stringValue="保留这段草稿"
    bar.requireCaptureAccess(for:"Whyboard")
    try snapshot("permission")
    check(bar.permissionIssue && request==nil,"permission guidance does not submit a question")
    bar.captureAccessReady()
    check(!bar.permissionIssue && bar.field.stringValue=="保留这段草稿" && request==nil,"permission change keeps draft and waits for a new user action")
    bar.requireCaptureAccess(for:"Whyboard");bar.escape()
    check(!bar.permissionIssue && bar.bar.isVisible,"dismiss permission hint without hiding the reader")
    bar.field.stringValue="";bar.clear()
    let home=bar.bar.frame
    let top=ReadingScope(source:scope.source,location:"",lines:[.init(text:"示例",rect:home.insetBy(dx:80,dy:15))])
    bar.select(top,on:display)
    bar.requireCaptureAccess(for:"Whyboard")
    check(bar.current?.id==top.id && !bar.permissionIssue,"denied reselection preserves the previous excerpt")
    check(!bar.bar.frame.intersects(top.area),"move toolbar out of selected text")
    bar.clear();check(bar.bar.frame==home,"return toolbar to original position on clear")
    bar.field.stringValue="圈出示例，说明为什么用它。";bar.select(scope,on:display)
    try snapshot("selection")
    bar.bar.appearance=NSAppearance(named:.darkAqua);try snapshot("dark");bar.bar.appearance=nil
    bar.toggleReview();try snapshot("proofread")
    bar.corrections[0].stringValue="f′(x) = 2x²"
    clickOutside()
    check(bar.corrections.first?.stringValue=="f′(x) = 2x²" && bar.bar.isVisible,"outside click preserves uncommitted corrections")
    bar.ask()
    check(bar.current?.lines.first?.text=="f′(x) = 2x²" && bar.current?.lines.first?.rect==lines[0].rect && request==nil,"formula correction preserves coordinates without sending")
    bar.toggleReview();bar.corrections[0].stringValue="old";bar.escape()
    check(bar.current?.lines.first?.text=="f′(x) = 2x²" && bar.bar.frame.height==78+bar.field.frame.height-23,"cancel edit restores preview")
    clickOutside();clickOutside()
    check(bar.bar.isVisible && !bar.bubble.isVisible && !bar.collapsed,"clicks outside the compact reader never switch to the floating W")
    bar.toggleBubble();try snapshot("bubble")
    check(bar.bubble.isVisible && !bar.bar.isVisible && bar.bubble.frame.width==38 && bar.current != nil,"fold to bubble without clearing source")
    (bar.bubble.contentView as! NSButton).performClick(nil);until{!bar.animating}
    check(!bar.bubble.isVisible && bar.bar.isVisible && bar.field.stringValue=="圈出示例，说明为什么用它。" && bar.current?.quote.hasPrefix("f′")==true,"click bubble to restore draft and corrections")
    bar.embedded=false;bar.select(scope,on:display)
    check(request==nil && bar.layer.ignoresMouseEvents,"selection never sends a model request")
    bar.ask();bar.connected=true
    check(pair && request==nil,"pairing does not replay a question")
    let editor=bar.field.currentEditor() as! NSTextView
    returnKey(shift:false)
    check(sends==1 && bar.field.currentEditor()===editor,"Return submits with keyboard focus retained")
    bar.ask();check(sends==1,"repeated Enter does not double submit")
    check(Set(request!.keys)==["mode","question","lines","history"] && request?["lines"] as? [String]==lines.map(\.text),"AI receives only selected text and question context, no pixels, path or geometry")
    clickOutside()
    check(bar.processing && bar.bar.isVisible && !bar.bubble.isVisible,"outside click while waiting keeps the question in flight")
    reply?(mock,nil)
    check(!bar.bubble.isVisible && bar.bar.isVisible && bar.collapsed && !bar.showingAnswer && !bar.layer.isVisible && bar.canvas.answer != nil,"late answer stays collapsed with the input visible")
    bar.toggleAnswer()
    try snapshot("followup")
    bar.toggleBubble();check(bar.canvas.answer != nil && !bar.layer.isVisible,"folding the reader also hides the annotation")
    bar.toggleBubble();until{!bar.animating};check(bar.canvas.answer != nil && bar.layer.isVisible && sends==1,"expand without resending")
    bar.recall={ [LocalStore.Entry(source:"阅读示例 · 第 1 页",question:"二次函数的顶点在哪里？",quote:"y = a(x − h)² + k",answer:"",explanation:"令 x = h，平方项为零，顶点为 (h, k)。",timestamp:1)] }
    bar.browse(1);until{bar.historyView?.rendered==true};try snapshot("recall")
    check(bar.recallIndex==0 && bar.field.stringValue.isEmpty,"recall never prefills a question")
    bar.ask();check(bar.recallIndex==0 && sends==1,"empty Return in history does not submit or change context")
    bar.escape();check(bar.recallIndex==nil && sends==1 && bar.canvas.answer != nil && bar.showingAnswer && bar.layer.isVisible,"without free space show the explanation in the bar and only the requested mark on the page, including after recall")
    check(bar.canvas.answer?.targets==[lines[index].rect] && stored?["ai"] as? String==mock["message"] as? String && bar.layer.ignoresMouseEvents,"mock model picks the actual Vision text row, draws a click-through annotation and saves answer")
    let view=AnnotationView(frame:CGRect(x:0,y:0,width:1120,height:area.height+160))
    view.scope=scope
    view.toolbar=CGRect(x:(view.bounds.width-root.bounds.width)/2,y:view.bounds.height-72,width:root.bounds.width,height:50)
    let points:[Object]=[ ["x":10,"y":85,"label":"A"],["x":20,"y":50,"label":""],["x":30,"y":25,"label":""],["x":40,"y":10,"label":""],["x":50,"y":5,"label":"(h, k)"],["x":60,"y":10,"label":""],["x":70,"y":25,"label":""],["x":80,"y":50,"label":""],["x":90,"y":85,"label":"B"] ]
    let edges:[Object]=(1..<points.count).map{["from":$0,"to":$0+1,"arrow":false]}
    check(Annotation(mock.merging(["diagram":["points":points,"edges":[["from":1,"to":10,"arrow":true]]]]){_,new in new},scope:scope)==nil,"reject unbound diagram edges")
    for style in ["circle","highlight","underline","lesson"] {
        var response=mock
        if style=="lesson" {
            response["style"]="underline"
            response["message"]="配方后，可以直接看出对称轴在哪。"
            response["steps"]=["令 x = h，顶点就是 (h, k)。","左右各走相同距离，A 和 B 一样高。"]
            response["diagram"]=["points":points,"edges":edges]
        }else{response["style"]=style}
        view.answer=Annotation(response,scope:scope)
        view.paper=Paper(image.cgImage(forProposedRect:nil,context:nil,hints:nil)!,in:area)
        check(view.paper?.dark(around:lines[index].rect)==true,"adapt pen to dark document independently of system theme")
        let preview=NSImage(size:view.bounds.size)
        preview.lockFocus()
        NSColor.windowBackgroundColor.setFill();view.bounds.fill();image.draw(in:area);view.draw(view.bounds)
        let root=bar.bar.contentView!;root.layoutSubtreeIfNeeded()
        let snapshot=root.bitmapImageRepForCachingDisplay(in:root.bounds)!
        root.cacheDisplay(in:root.bounds,to:snapshot)
        let box=CGRect(x:(view.bounds.width-root.bounds.width)/2,y:view.bounds.height-root.bounds.height-10,width:root.bounds.width,height:root.bounds.height)
        let note=view.noteFrame
        check(view.answer != nil && note.isEmpty==(view.freeSpace(for:view.answer!,toolbar:view.toolbar)==nil),"use clear paper whenever space permits: \(style)")
        check(!note.intersects(view.toolbar) && !note.intersects(lines[index].rect),"note avoids the toolbar and target")
        snapshot.draw(in:box,from:.zero,operation:.sourceOver,fraction:1,respectFlipped:false,hints:nil)
        preview.unlockFocus()
        let data=NSBitmapImageRep(data:preview.tiffRepresentation!)!.representation(using:.png,properties:[:])!
        try data.write(to:out.appendingPathComponent("annotation-\(style).png"))
    }
    bar.field.stringValue="为什么？";bar.ask()
    check((request?["history"] as? [Object])?.count==2,"follow-up uses the current selection history")
    check(!bar.showingAnswer && !bar.layer.isVisible,"the previous answer and marks leave the screen while a follow-up is loading")
    stored=nil;bar.moved();bar.field.stringValue="下一问";reply?(mock,nil)
    check(bar.current?.id==scope.id && !bar.anchored && bar.showingAnswer && stored != nil && !bar.layer.isVisible,"scroll keeps in-flight answers, drops stale overlay")
    check(bar.field.stringValue=="下一问","preserve a new draft while the answer arrives")
    let sentBeforeMark=sends;bar.field.stringValue="圈出这一行";bar.ask()
    check(sends==sentBeforeMark && !bar.layer.isVisible && bar.current != nil,"stale coordinates cannot draw or send a mark request")
    bar.field.stringValue="为什么？"
    bar.select(scope,on:display);bar.ask();reply?(nil,"连接已断开")
    check(bar.current != nil && bar.field.stringValue=="为什么？" && bar.bar.frame.height==78,"failure keeps context and instruction available to retry")
    var cancelled=false
    bar.pairing=true;bar.cancelPairing={cancelled=true};bar.moved()
    check(bar.pairing && !bar.anchored && bar.current != nil,"scroll during pairing only invalidates original position")
    bar.escape()
    check(cancelled && !bar.pairing && bar.current==nil,"Escape cancels pending pairing")
    bar.choose(on:display){picked=$0};bar.escape()
    check(picked==nil && bar.layer.ignoresMouseEvents && bar.bar.isVisible,"Escape cancels region selection")
    // A known formula is typeset offline, with no source text embedded in the resulting PNG.
    func until(_ predicate:()->Bool){
        let deadline=Date().addingTimeInterval(9)
        while !predicate() && deadline.timeIntervalSinceNow>0 {RunLoop.current.run(until:Date().addingTimeInterval(0.03))}
    }
    let latex=#"\lim_{x\to0^+}\frac{1}{x^3}\int_0^x\frac{\ln(1+t^2)}{\sqrt{1+t^4}}\,dt"#
    let second=#"\int_0^1\!\int_{x^2}^{\sqrt{x}}\frac{e^{xy}}{1+y^2}\,dy\,dx"#
    let sample=FormulaView();sample.appearance=NSAppearance(named:.aqua)
    sample.frame=CGRect(x:0,y:0,width:610,height:112)
    sample.display(latex+"\\qquad "+second)
    until{sample.rendered};check(sample.rendered,"offline formula rendering, one-sided limit and iterated integral")
    func bitmap(_ view:FormulaView)->NSImage {
        var shot:NSImage?
        let config=WKSnapshotConfiguration();config.snapshotWidth=NSNumber(value:Double(view.bounds.width)*2)
        view.takeSnapshot(with:config){image,_ in shot=image}
        until{shot != nil};return shot!
    }
    let original=bitmap(sample)
    let bounds=CGRect(x:146,y:390,width:610,height:112)
    let crop=ReadingCrop(original.cgImage(forProposedRect:nil,context:nil,hints:nil)!,in:bounds)!
    let png=Data(base64Encoded:crop.png)!
    try png.write(to:out.appendingPathComponent("formula-source.png"))
    let picture=ReadingScope(source:scope.source,location:scope.location,lines:[],crop:crop)
    let region=["left":50,"top":100,"right":450,"bottom":900]
    let answer:Object=["kind":"annotation","style":"underline","lines":[Int](),"regions":[region],"latex":latex,"message":"这里是右极限，积分上限随 x 变化。"]
    bar.field.stringValue="";bar.select(picture,on:display);let prior=sends
    bar.ask();check(sends==prior && bar.attachment.state == .off && !bar.layer.isVisible && bar.showingExcerpt,"a crop waits at a local preview with no automatic marks")
    let remove=root.subviews.compactMap{$0 as? NSButton}.first{$0.accessibilityLabel()=="移除选区"}!
    bar.apply(WorkspaceAppearance("appearance:newyear:0")!)
    let input=bar.field.currentEditor() as! NSTextView
    markPinyin("zhe",in:input);try snapshot("crop-composing")
    bar.ask();bar.sendLesson();bar.escape();clickOutside()
    check(input.hasMarkedText() && bar.showingExcerpt && bar.current?.id==picture.id && sends==prior,"marked pinyin protects a crop from outside clicks, Escape and both send actions")
    input.insertText("这一步为什么成立？",replacementRange:input.markedRange())
    bar.attachment.performClick(nil);try snapshot("wrong-crop")
    clickOutside()
    let restoreCrop=root.subviews.compactMap{$0 as? NSButton}.first{$0.accessibilityLabel()=="展开原图" && !$0.isHidden}
    check(restoreCrop != nil && !bar.showingExcerpt && bar.bar.frame.height==78 && bar.current?.id==picture.id && bar.attachment.state == .on && input.string=="这一步为什么成立？","outside click leaves the input, draft and crop consent available")
    restoreCrop?.performClick(nil)
    check(bar.showingExcerpt && sends==prior,"restore the crop preview without submitting")
    let removePoint=CGPoint(x:remove.frame.midX,y:remove.frame.midY)
    check(!remove.isHidden && root.hitTest(removePoint)===remove && !remove.frame.intersects(bar.attachment.frame),"the remove icon receives clicks next to the attachment checkbox")
    remove.performClick(nil)
    check(bar.current==nil && !bar.showingExcerpt && bar.attachment.state == .off && remove.isHidden && sends==prior && bar.bar.frame.height==50,"remove a wrong screenshot, its text and image consent without sending")
    check(bar.field.currentEditor()===input && input.string=="这一步为什么成立？" && !bar.layer.isVisible,"removing a screenshot keeps the question, focus and typing position")
    try snapshot("crop-removed")
    bar.select(picture,on:display);check(bar.attachment.state == .off && bar.field.stringValue=="这一步为什么成立？","reselecting starts with no attachment and the same question")
    let reselected=bar.field.currentEditor() as! NSTextView
    let shortHeight=bar.bar.frame.height
    replaceDraft(longQuestion,in:reselected);try snapshot("crop-wrap")
    check(bar.bar.frame.height>shortHeight && bar.showingExcerpt && remove.frame.maxY<bar.field.convert(bar.field.bounds,to:root).minY && root.hitTest(removePoint)===remove,"typing multiple lines moves the screenshot and remove button below the question")
    reselected.insertText("",replacementRange:NSRange(location:0,length:reselected.string.utf16.count))
    reselected.doCommand(by:#selector(NSResponder.deleteBackward(_:)))
    check(bar.current==nil && !bar.showingExcerpt && bar.bar.isVisible,"empty Backspace removes the selected image")
    bar.select(picture,on:display);bar.escape()
    check(bar.current==nil && remove.isHidden && bar.field.stringValue.isEmpty,"Escape removes the image and returns to screen mode")
    bar.select(picture,on:display);bar.apply(WorkspaceAppearance("appearance:light:0")!)
    bar.attachment.performClick(nil);try snapshot("attach")
    bar.field.stringValue="   ";bar.ask()
    check(sends==prior && bar.current?.area==bounds,"attaching never sends or expands the crop")
    bar.field.stringValue="只识别原式"
    bar.moved();bar.moved()
    check(bar.showingExcerpt && bar.attachment.state == .on && bar.field.stringValue=="只识别原式" && sends==prior && !bar.anchored,"paging while typing preserves draft and original crop without sending")
    bar.ask();check(request?["cropPng"] as? String==crop.png && (request?["lines"] as? [String])?.isEmpty==true,"explicit image-only request without local coordinates")
    reply?(answer,nil)
    check(!bar.layer.isVisible && bar.showingAnswer,"an unsolicited underline from the model cannot paint over the document")
    until{bar.formula?.rendered==true};check(bar.formula?.rendered==true && bar.formula?.latex==latex,"typeset returned formula in the original bar")
    func saveFormula(_ name:String)throws {
        until{!bar.animating}
        let rendered=bitmap(bar.formula!)
        let combined=NSImage(size:root.bounds.size);combined.lockFocus();root.layoutSubtreeIfNeeded()
        let backing=root.bitmapImageRepForCachingDisplay(in:root.bounds)!;root.cacheDisplay(in:root.bounds,to:backing)
        backing.draw(in:root.bounds);rendered.draw(in:bar.formula!.frame);combined.unlockFocus()
        try NSBitmapImageRep(data:combined.tiffRepresentation!)!.representation(using:.png,properties:[:])!.write(to:out.appendingPathComponent(name+".png"))
    }
    try saveFormula("formula-bar")
    let savedCount=sends
    bar.field.stringValue="追问草稿"
    bar.collapseIfOutside(CGPoint(x:bar.bar.frame.midX,y:bar.bar.frame.minY+20))
    check(bar.showingAnswer,"click inside formula keeps the answer expanded")
    clickOutside();clickOutside();try snapshot("collapsed")
    let details=root.subviews.compactMap{$0 as? NSControl}.filter{!$0.isHidden}
    let movedLabel=details.first{($0 as? NSTextField)?.stringValue=="原文已移动"}
    check(movedLabel != nil && details.allSatisfy{$0.frame.midY==movedLabel?.frame.midY},"status, disclosure, save, attachment and copy actions share one center line")
    check(bar.bar.isVisible && bar.bar.frame.height==78 && !bar.showingAnswer && bar.canvas.answer?.latex==latex,"collapse just the answer and keep the toolbar")
    bar.toggleAnswer()
    check(bar.showingAnswer && bar.field.stringValue=="追问草稿" && sends==savedCount,"expand without losing the draft or sending again")
    let followup=bar.field.currentEditor() as! NSTextView
    replaceDraft(longQuestion,in:followup);try saveFormula("formula-wrap")
    check(bar.formula!.frame.maxY<bar.field.convert(bar.field.bounds,to:root).minY && display.visibleFrame.contains(bar.bar.frame),"a long follow-up leaves room for the typeset answer")
    replaceDraft("",in:followup)
    bar.field.stringValue=""
    let originalAppearance=bar.bar.appearance
    for id in ["pine","sky","ember","mint","newyear","rain","dark","light"] {
        let theme=WorkspaceAppearance("appearance:\(id):1")!
        bar.bar.appearance=theme.style;bar.apply(theme)
        var paper:String?
        bar.formula?.evaluateJavaScript("document.body.style.backgroundColor"){ value,_ in paper=value as? String }
        until{paper != nil}
        let rgb=Int(theme.paper,radix:16)!
        check(paper=="rgb(\(rgb>>16), \((rgb>>8)&255), \(rgb&255))" && bar.canvas.paused && bar.formula?.latex==latex && bar.showingAnswer,"\(id) preserves the answer and recolours the formula while paused")
        if id=="ember" || id=="rain" {try saveFormula("formula-\(id)")}
    }
    bar.apply(WorkspaceAppearance("appearance:light:0")!);bar.bar.appearance=originalAppearance
    check(!bar.canvas.paused && WorkspaceAppearance("appearance:other:0")==nil,"resume animations and reject unknown preferences")
    let mark=bar.canvas.answer!.targets[0]
    check(abs(mark.minX-176.5)<0.1 && abs(mark.minY-401.2)<0.1 && abs(mark.width-244)<0.1,"crop coordinates map to AppKit points, independent of Retina scale")
    check((stored?["ai"] as? String)?.contains(latex)==true && !(try! String(decoding:JSONSerialization.data(withJSONObject:stored!,options:.withoutEscapingSlashes),as:UTF8.self)).contains(crop.png),"store the recognized expression, never the PNG")
    bar.pasteboard=NSPasteboard.withUniqueName();bar.toggleReview()
    check(bar.pasteboard.string(forType:.string)==latex,"copy LaTeX verbatim to isolated pasteboard");bar.pasteboard.releaseGlobally()
    bar.browse(1);bar.escape();check(bar.formula?.isHidden==false && bar.attachment.state == .off,"restore formula after recall without reattaching image")
    let old=bar.bar.frame
    bar.field.stringValue="为什么？";moveOrb(bar.bar,dx:50,dy:-70)
    check(bar.bar.isVisible && bar.bar.frame==old.offsetBy(dx:50,dy:-70) && bar.canvas.toolbar==bar.bar.frame && bar.formula?.window===bar.bar,"drag expanded W moves the whole panel, including typeset math")
    moveOrb(bar.bar,dx:1,dy:1);until{!bar.animating}
    check(bar.bubble.isVisible && !bar.bar.isVisible,"small pointer jitter still toggles the orb")
    let orb=bar.bubble.frame;moveOrb(bar.bubble,dx:60,dy:-24)
    check(!bar.bar.isVisible && bar.bubble.frame==orb.offsetBy(dx:60,dy:-24),"drag collapsed W without triggering a click")
    moveOrb(bar.bubble,dx:0,dy:0);until{!bar.animating}
    check(bar.bar.isVisible && bar.bar.frame==old.offsetBy(dx:110,dy:-94) && bar.field.stringValue=="为什么？" && bar.canvas.answer?.latex==latex,"expand at moved position with draft and formula intact")
    moveOrb(bar.bar,dx:0,dy:-display.frame.height)
    check(bar.bar.frame.minY==display.frame.minY && bar.bar.constrainFrameRect(bar.bar.frame,to:display)==bar.bar.frame,"expanded reader reaches the physical bottom even with a reserved Dock strip")
    bar.displayChanged()
    check(bar.bar.frame.minY==display.frame.minY && (display.visibleFrame.contains(bar.bar.frame) || bar.bar.level.rawValue>Int(CGWindowLevelForKey(.dockWindow))),"Space changes keep the reader reachable in the Dock strip")
    bar.toggleAnswer();bar.toggleAnswer()
    check(bar.bar.frame.minY==display.frame.minY && bar.showingAnswer,"resizing at the bottom stays anchored")
    moveOrb(bar.bar,dx:0,dy:0);until{!bar.animating};moveOrb(bar.bubble,dx:display.frame.width,dy:-display.frame.height)
    check(bar.bubble.frame.minY==display.frame.minY && bar.bubble.frame.maxX==display.frame.maxX && display.frame.contains(bar.bubble.frame),"floating W reaches the lower corner without going off screen")
    hover(floating,true);until{hintWindow("展开伴读") != nil}
    check(hintWindow("展开伴读").map{display.frame.contains($0.frame) && $0.frame.minY>=bar.bubble.frame.maxY}==true,"floating W shows help above the bottom corner")
    moveOrb(bar.bubble,dx:0,dy:0)
    if motion {
        until{(root.layer?.mask as? CAShapeLayer)?.path.map{$0.boundingBox.width>160} ?? true}
        let reveal=(root.layer?.mask as? CAShapeLayer)?.path?.boundingBox ?? .zero
        let w=buttons.first{$0.accessibilityLabel()?.contains("收起为悬浮")==true}!
        let mark=w.convert(w.bounds,to:root)
        check(reveal.minX>0 && reveal.contains(CGPoint(x:mark.midX,y:mark.midY)) && mark.maxX<bar.field.convert(bar.field.bounds,to:root).minX,"the W leads the input row when unfolding from the bottom right")
    }
    until{!bar.animating}
    check(bar.bar.isVisible && display.frame.contains(bar.bar.frame) && bar.bar.frame.minY==display.frame.minY && hintWindow("展开伴读")==nil,"edge expansion stays at the display bottom and dismisses hover help")
    moveOrb(bar.bar,dx:display.visibleFrame.maxX-display.frame.maxX-80,dy:display.visibleFrame.minY-display.frame.minY+20)
    check(display.visibleFrame.contains(bar.bar.frame) && bar.bar.level.rawValue==NSWindow.Level.floating.rawValue+1,"dragging away from the Dock restores the normal window level")
    bar.ask();check(request?["cropPng"]==nil && (request?["lines"] as? [String])==[latex],"image-only formula allows a text follow-up with no further uploads")
    reply?(["kind":"annotation","style":"none","lines":[Int](),"message":"积分上限 x 从右侧趋近零。"],nil)
    check(!bar.layer.isVisible && bar.formula?.isHidden==false && bar.formula?.latex==latex && bar.canvas.answer?.message.hasPrefix("积分上限")==true,"keep the original equation visible during text follow-ups")
    bar.clear()
    bar.select(picture,on:display);bar.attachment.performClick(nil);bar.field.stringValue="识别原式";bar.ask()
    reply?(["kind":"annotation","style":"underline","lines":[Int](),"regions":[Object](),"message":"请重新框选积分上限。"],nil)
    check(bar.canvas.answer?.targets.isEmpty==true && bar.attachment.state == .off && bar.showingAnswer && bar.formula?.latex=="","unclear image leaves only a note and clears image consent")
    check(Annotation(answer,scope:picture)==nil && Annotation(answer.merging(["regions":[["left":0,"top":20,"right":1001,"bottom":900]]]){_,b in b},scope:picture,attached:true)==nil,"block unrequested and out-of-bounds visual replies")
    let ordinary=ReadingScope(source:scope.source,location:scope.location,lines:[.init(text:"普通文字",rect:bounds)],crop:crop)
    bar.select(ordinary,on:display);bar.field.stringValue="保留选段";bar.toggleBubble()
    bar.setWorkspaceHidden(true);bar.toggleBubble()
    check(!bar.bubble.isVisible && !bar.bar.isVisible && !bar.layer.isVisible,"fullscreen suppresses the floating W")
    bar.setWorkspaceHidden(false)
    check(bar.bubble.isVisible && bar.field.stringValue=="保留选段" && bar.current?.id==ordinary.id && !bar.anchored,"restore folded selection without coordinates")
    let beforeFullscreen=sends
    bar.toggleBubble();bar.select(ordinary,on:display);bar.field.stringValue="高亮这段";bar.ask()
    check(sends==beforeFullscreen+1,"start mark before entering fullscreen")
    bar.setWorkspaceHidden(true)
    reply?(mock.merging(["lines":[1]]){_,b in b},nil)
    check(!bar.bar.isVisible && !bar.layer.isVisible && bar.showingAnswer,"late answers stay hidden in fullscreen")
    bar.setWorkspaceHidden(false)
    check(bar.bar.isVisible && bar.showingAnswer && !bar.layer.isVisible,"return to expanded answer without old marks")
    bar.select(ordinary,on:display)
    check(bar.attachment.state == .off && bar.formula?.isHidden==true,"new selection resets image consent and prior math")
    let count=sends;bar.ask();check(count==sends,"empty text selection cannot trigger a request")
    bar.field.stringValue="翻译";bar.ask();check(request?["cropPng"]==nil && sends==count+1,"normal OCR stays text only")
    reply?(["kind":"annotation","style":"none","lines":[Int](),"message":"Plain text."],nil)
    bar.attachment.performClick(nil);bar.field.stringValue="再看原图";bar.ask();bar.moved();reply?(answer,nil)
    check(bar.current?.id==ordinary.id && bar.formula?.latex==latex && !bar.layer.isVisible,"scroll retains late formula without drawing on the new page")
    bar.select(ordinary,on:display);bar.field.stringValue="划出重点";bar.ask();bar.moved();reply?(mock.merging(["lines":[1]]){_,b in b},nil)
    check(!bar.layer.isVisible && bar.showingAnswer,"mark arriving after a scroll stays in the answer panel")
    bar.field.stringValue="解释";bar.ask();let stale=reply;bar.clear();stale?(mock,nil)
    check(bar.current==nil && !bar.showingAnswer,"explicit clear still discards a stale answer")
    let derivative=#"\begin{aligned}\left[1+\left(\frac{dy}{dx}\right)^2\right]y&=C\\[5pt]\frac{dy}{dx}&=\sqrt{\frac{C-y}{y}}\end{aligned}"#
    sample.frame.size=CGSize(width:360,height:180);sample.display(derivative);until{sample.rendered}
    let formImage=bitmap(sample),regionBox=CGRect(x:200,y:380,width:360,height:180)
    let formCrop=ReadingCrop(formImage.cgImage(forProposedRect:nil,context:nil,hints:nil)!,in:regionBox)!
    let fragments=["一-+（岁），=C","dy二へ","dx","C−y"].enumerated().map{Source.Line(text:$0.element,rect:CGRect(x:305,y:[505,438,413,421][$0.offset],width:155,height:20))}
    let broken=ReadingScope(source:scope.source,location:scope.location,lines:fragments,crop:formCrop)
    bar.field.stringValue="";bar.select(broken,on:display);try snapshot("math-preview")
    let requests=sends;bar.field.stringValue="这两式怎么变形？";bar.ask()
    check(bar.showingExcerpt && sends==requests && !bar.layer.isVisible,"garbled fraction OCR cannot be sent as text without review")
    bar.toggleReview();try snapshot("math-proofread")
    check(bar.corrections.count==2 && bar.corrections.allSatisfy{$0.stringValue.isEmpty},"group broken derivative and radical rows under the intact image")
    bar.escape();bar.attachment.performClick(nil);bar.ask()
    check((request?["lines"] as? [String])?.isEmpty==true && request?["cropPng"] as? String==formCrop.png,"no corrupted OCR hints accompany the original image")
    let explanation:Object=["kind":"annotation","style":"none","lines":[Int](),"latex":derivative,"message":"在 $y>0$ 时，可以这样变形：","steps":[#"两边除以 $y$，再减去 $1$。"#,#"得到 $$\left(\frac{dy}{dx}\right)^2=\frac{C-y}{y}$$"#,#"若斜率非负，取正根：$\frac{dy}{dx}=\sqrt{\frac{C-y}{y}}$。"#]]
    reply?(explanation,nil)
    until{bar.formula?.rendered==true};try saveFormula("derivative-result")
    check(bar.current?.quote==derivative && bar.showingAnswer && !bar.layer.isVisible,"clean formulas replace corrupted OCR for follow-ups without marking the page")
    func checkPage(_ page:FormulaView){
        var fits:Bool?
        page.evaluateJavaScript("document.querySelectorAll('.katex').length===6 && document.querySelectorAll('li').length===3 && document.documentElement.scrollHeight<=innerHeight+1 && document.documentElement.scrollWidth<=innerWidth+1"){value,_ in fits=value as? Bool}
        until{fits != nil};check(fits==true,"original, inline math and derivation share one fully visible page")
    }
    checkPage(bar.formula!)
    bar.field.stringValue="追问草稿";bar.moved()
    bar.recall={ [LocalStore.Entry(source:"示例",question:"这两式怎么变形？",quote:derivative,answer:"",explanation:"",timestamp:1,latex:derivative,annotation:explanation)] }
    let menu=bar.recentMenu()!;menu.performActionForItem(at:2)
    until{bar.historyView?.rendered==true};checkPage(bar.historyView!)
    check(bar.recallIndex==0 && !bar.showingAnswer,"history menu opens the chosen typeset explanation")
    bar.escape();check(bar.showingAnswer && bar.field.stringValue=="追问草稿" && bar.current?.quote==derivative,"closing history restores draft and current selection")
    // Unicode from model answers must survive display without editing the saved exchange.
    let coefficient=#"直接比较 $\epsilon$ 前面的系数，就得到 $ƒ x=-y, ƒ y=x$。"#
    let unicodeReply:Object=["kind":"annotation","style":"none","lines":[Int](),"message":coefficient,
        "steps":["比较 $𝜉\u{00a0}x=-y，𝜉\u{2009}y=x$。",#"再看 $\delta x=-y,\delta y=x$。"#]]
    bar.apply(WorkspaceAppearance("appearance:newyear:0")!)
    bar.select(scope,on:display);bar.field.stringValue="怎么比较系数？";bar.ask();reply?(unicodeReply,nil)
    func checkCoefficients(_ page:FormulaView,_ label:String){
        until{page.rendered}
        var valid:Bool?
        page.evaluateJavaScript("""
            (()=>{
              const text=document.querySelector('main > p'), math=text?.querySelectorAll('.katex-html')[1];
              return !!math && !text.textContent.includes('$') && math.querySelectorAll('.mrel').length===2 &&
                math.textContent.replace(/\\s/g,'')==='ƒx=−y,ƒy=x' && document.querySelectorAll('li .katex').length===2 &&
                !document.querySelector('li').textContent.includes('$') && !document.querySelector('.katex-error');
            })()
            """){value,_ in valid=value as? Bool}
        until{valid != nil};check(valid==true,"Unicode coefficient equations render as inline math in \(label)")
    }
    until{bar.formula?.rendered==true};try saveFormula("coefficient-result")
    checkCoefficients(bar.formula!,"the live answer and steps")
    check((stored?["annotation"] as? Object)?["message"] as? String==coefficient,"typesetting does not rewrite the original equation")
    bar.recall={ [LocalStore.Entry(source:"示例",question:"怎么比较系数？",quote:"",answer:"",explanation:"",timestamp:1,annotation:unicodeReply)] }
    bar.browse(1);checkCoefficients(bar.historyView!,"reopened history");bar.escape()
    let escaped=#"由此得到 $$\ne^{i\theta}=\cos\theta+i\sin\theta\n$$，且 $x\ne y$。"#
    let cleaned=#"$$e^{i\theta}=\cos\theta+i\sin\theta$$"#
    let displayReply:Object=["kind":"annotation","style":"none","lines":[Int](),"message":escaped]
    bar.select(ordinary,on:display);bar.field.stringValue="解释等式";bar.ask();reply?(displayReply,nil)
    until{bar.formula?.rendered==true};try saveFormula("display-result")
    let cite=root.subviews.compactMap{$0 as? NSButton}.first{$0.accessibilityLabel()=="引用回答"}!
    func selectedQuote(_ view:FormulaView,_ selection:String){
        var ready=false
        view.evaluateJavaScript("""
            (()=>{const range=document.createRange();\(selection)
              const s=window.getSelection();s.removeAllRanges();s.addRange(range);return !s.isCollapsed;})()
            """){value,_ in ready=value as? Bool ?? false}
        until{ready};check(ready && !cite.isHidden,"rendered text and math are selectable for citation")
        cite.performClick(nil);until{bar.quotedText != nil}
    }
    let beforeQuote=sends
    bar.attachment.performClick(nil);bar.field.stringValue="为什么成立？"
    selectedQuote(bar.formula!,"range.selectNodeContents(document.querySelector('.katex-display .katex-html .mord'));")
    check(bar.quotedText==cleaned && bar.field.stringValue=="为什么成立？" && sends==beforeQuote && bar.attachment.isHidden,"partial glyph selection cites exactly one clean display equation without sending")
    until{bar.quotePreview?.rendered==true}
    var previewMath:Bool?,previewShot:CGImage?
    bar.quotePreview?.evaluateJavaScript("document.querySelectorAll('.preview .katex').length===1 && !document.body.innerText.includes('$') && document.body.scrollHeight<=innerHeight"){value,_ in previewMath=value as? Bool}
    until{previewMath != nil};check(previewMath==true,"quote preview also typesets the selected formula")
    Task { @MainActor in previewShot=try? await bar.panelImage(in:bar.bar.frame) }
    until{previewShot != nil};check(previewShot != nil,"capture the entire reader including both WebKit surfaces")
    try NSBitmapImageRep(cgImage:previewShot!).representation(using:.png,properties:[:])!.write(to:out.appendingPathComponent("quoted-formula.png"))
    bar.choose(on:display){picked=$0};clickOutside()
    check(bar.bar.isVisible && bar.showingAnswer && bar.picking && bar.quotedText==cleaned,"selection overlay keeps the answer, equation and pending reference visible")
    bar.escape();check(!overlay.isVisible && bar.quotedText==cleaned && bar.attachment.state == .on,"cancelling a screenshot preserves the quote and prior image choice")
    bar.escape();check(bar.quotedText==nil && !bar.attachment.isHidden && bar.attachment.state == .on && bar.field.stringValue=="为什么成立？","removing a reference restores the original draft and crop consent")
    cite.performClick(nil);until{bar.quotedText != nil}
    let passage=#"由此得到 $$e^{i\theta}=\cos\theta+i\sin\theta$$，且 $x\ne y$。"#
    check(bar.quotedText==passage,"preserve prose and the genuine not-equal command around a display with escaped newlines")
    bar.recall={ [LocalStore.Entry(source:"讲义",question:"怎么比较系数？",quote:"其他原文",answer:"",explanation:"",timestamp:1,annotation:unicodeReply)] }
    bar.browse(1);until{bar.historyView?.rendered==true}
    bar.choose(on:display){picked=$0};bar.escape()
    check(bar.recallIndex==0 && bar.historyView?.isHidden==false && bar.quotedText==nil,"cancelling the picker inside history keeps the same entry and isolates its quote")
    selectedQuote(bar.historyView!,"const node=document.querySelector('main > p').firstChild;range.setStart(node,2);range.setEnd(node,4);")
    check(bar.quotedText=="比较","quote only selected prose from a history answer")
    bar.field.stringValue="什么意思？";bar.ask()
    check(request?["lines"] as? [String]==["比较"] && request?["cropPng"]==nil && request?["screen"]==nil,"cited history request excludes the old source and live attachment")
    reply?(displayReply,nil);check(stored?["quote"] as? String=="比较" && bar.quotedText==nil,"save the history reference with its follow-up")
    bar.escape();check(bar.quotedText==passage && bar.field.stringValue=="为什么成立？","returning from history restores the live reference")
    bar.ask();check(request?["lines"] as? [String]==[passage] && request?["cropPng"]==nil && request?["screen"]==nil && (request?["history"] as? [Object])?.count==2,"quoted question sends text plus its own conversation without the checked image")
    reply?(nil,"测试断开");check(bar.quotedText==passage && bar.attachment.state == .on,"failed reply preserves the citation and original selection for retry")
    bar.ask();reply?(displayReply,nil);until{bar.formula?.rendered==true}
    check(bar.quotedText==nil && bar.current?.quote==passage && bar.current?.crop==nil && !bar.anchored && stored?["quote"] as? String==passage,"successful follow-up keeps a text reference without stale coordinates")
    let box=bar.bar.convertToScreen(bar.formula!.frame).insetBy(dx:2,dy:2).integral
    let beforeShot=sends
    bar.choose(on:display){region in
        guard let region else {return}
        check(!overlay.isVisible && bar.intersectsReader(region) && bar.bar.frame.contains(region),"the picker is gone before capturing the panel")
        bar.scan(on:display,anchored:false){
            guard let shot=try await bar.panelImage(in:region) else {return nil}
            return ReadingScope(source:Source(title:"伴读回答",url:nil),location:"",lines:[],crop:ReadingCrop(shot,in:region),fromReader:true)
        }
    }
    bar.picker.pick?(box);until{!bar.processing}
    check(bar.showingExcerpt && bar.current?.crop?.area==box && !bar.anchored && bar.attachment.state == .off && beforeShot==sends,"a self-capture opens a local cropped preview without sending or authorizing ink")
    let shotData=Data(base64Encoded:bar.current!.crop!.png)!
    try shotData.write(to:out.appendingPathComponent("self-capture.png"))
    let shot=NSBitmapImageRep(data:shotData)!
    check(abs(CGFloat(shot.pixelsWide)/box.width-CGFloat(shot.pixelsHigh)/box.height)<0.05 && (try? Source.recognize(shot.cgImage!))?.contains("得到")==true,"the cropped WebKit image contains the actual answer at the correct scale")
    let five=#"\begin{aligned}f(x)&=\frac{x^2+2x+1}{x+1}\\x&\ne-1\\x^2+2x+1&=(x+1)^2\\f(x)&=x+1\\\lim_{x\to-1}f(x)&=0\end{aligned}"#
    bar.apply(WorkspaceAppearance("appearance:mint:0")!)
    bar.select(picture,on:display);bar.attachment.performClick(nil);bar.field.stringValue="为什么这里可以约分？";bar.ask()
    reply?(["kind":"annotation","style":"none","lines":[Int](),"latex":five,"message":"约分前先看分母。只要它不为零，就能在分子、分母中约去相同的因子。","steps":["第2行：因为分母 $x+1$ 不能为零，所以要排除 $x=-1$。","第3行：把分子写成完全平方，就能看出它含有两个相同的因子。","第4行：约掉一个公因子，原式就化成了 $x+1$。","第5行：当 $x$ 趋近 $-1$ 时，$x+1$ 趋近零。"]],nil)
    until{bar.formula?.rendered==true};try saveFormula("five-equations")
    check(bar.bar.frame.width==640 && bar.formula!.contentHeight<=bar.formula!.bounds.height && display.visibleFrame.contains(bar.bar.frame),"five equations with four steps fit one adaptive reading surface")
    var paired:Bool?
    bar.formula?.evaluateJavaScript("document.querySelectorAll('.derivation > div > p').length===5 && document.querySelectorAll('.derivation .katex-display').length===5"){value,_ in paired=value as? Bool}
    until{paired != nil};check(paired==true && bar.formula?.latex==five,"each explicitly referenced source row sits with its explanation and remains copyable")
    bar.toggleBubble();until{!bar.animating};bar.toggleBubble();until{!bar.animating}
    check(bar.bar.frame.width==640 && bar.formula?.alphaValue==1,"reopen detailed answer without squeezing the equations")
    let detailedFrame=bar.bar.frame
    bar.field.stringValue="追问草稿";let activeEditor=bar.field.currentEditor()
    clickOutside()
    if motion {
        until{bar.bar.frame.width<640}
        let width=bar.bar.frame.width
        check(width>500 && bar.bar.frame.minX==detailedFrame.minX && selectButton.frame.minX==width-86 && bar.field.frame.maxX==lessonButton.frame.minX-8,"intermediate width anchors the W and tracks trailing controls")
        bar.toggleAnswer()
        check(abs(bar.bar.frame.width-width)<3 && bar.formula?.frame.width==604,"reversing a width change keeps the original formula layout")
        until{!bar.animating}
        check(bar.bar.frame==detailedFrame && bar.field.currentEditor()===activeEditor && bar.field.stringValue=="追问草稿","mid-transition reversal keeps the draft and first responder")
        clickOutside()
    }
    until{!bar.animating};try snapshot("motion-compact")
    check(bar.bar.frame.width==500 && bar.bar.frame.height==78 && bar.bar.frame.maxY==detailedFrame.maxY,"collapse to a compact input at the same top edge")
    bar.toggleAnswer()
    if motion {
        until{bar.bar.frame.width>500}
        check(bar.bar.frame.width<640 && bar.formula?.frame.width==604 && display.visibleFrame.contains(bar.bar.frame),"expansion grows within the screen without reflowing math")
    }
    bar.choose(on:display){picked=$0}
    check(!bar.animating && bar.picking && bar.bar.frame==detailedFrame && bar.formula?.alphaValue==1,"finish the transition before selecting a self-capture")
    bar.escape();bar.field.stringValue=""
    bar.apply(WorkspaceAppearance("appearance:mint:1")!);bar.toggleAnswer()
    check(!bar.animating && bar.bar.frame.width==500,"pause motion also skips width interpolation")
    bar.apply(WorkspaceAppearance("appearance:mint:0")!)
    let compactFrame=bar.bar.frame
    bar.recall={ [LocalStore.Entry(source:"讲义",question:"示例",quote:String(repeating:"较长的选文。\n",count:90),answer:"",explanation:"解答",timestamp:1,latex:five)] }
    bar.browse(1)
    check(!motion || (bar.animating && bar.bar.frame.width<640),"wide history opens from the compact answer")
    until{bar.historyView?.rendered==true && !bar.animating}
    var scrolls:Bool?
    bar.historyView?.evaluateJavaScript("window.scrollTo(0,240);scrollY>0 && document.querySelector('.original').getBoundingClientRect().top<0 && document.querySelectorAll('main').length===1"){value,_ in scrolls=value as? Bool}
    until{scrolls != nil};check(scrolls==true && display.visibleFrame.contains(bar.bar.frame),"long history scrolls as one document with the original formula")
    bar.escape()
    check(!motion || (bar.animating && bar.bar.frame.width>500),"returning from history animates back from its current width")
    until{!bar.animating}
    check(bar.bar.frame==compactFrame && bar.collapsed,"leaving history restores the compact bar at the same position")
    bar.toggleAnswer();until{!bar.animating};bar.apply(WorkspaceAppearance("appearance:light:0")!)
    // Optional offline replay of a validated reply to the two expressions above.
    if let data=try? Data(contentsOf:out.appendingPathComponent("formula-replay.json")) {
        let live=try JSONSerialization.jsonObject(with:data) as! Object
        bar.field.stringValue="转写并划出两条公式";bar.select(picture,on:display);bar.attachment.performClick(nil);bar.ask();reply?(live,nil)
        until{bar.formula?.rendered==true}
        check(bar.formula?.rendered==true && bar.canvas.answer?.targets.count==2,"replay both model-recognized expressions and positions offline")
        try saveFormula("formula-result")
        let frame=NSRect(x:0,y:0,width:920,height:580),draw=AnnotationView(frame:frame)
        draw.scope=picture;draw.answer=bar.canvas.answer
        let page=NSImage(size:frame.size);page.lockFocus()
        NSColor(srgbRed:1,green:0.992,blue:0.961,alpha:1).setFill();frame.fill();original.draw(in:bounds);page.unlockFocus()
        draw.paper=Paper(page.cgImage(forProposedRect:nil,context:nil,hints:nil)!,in:frame)
        let combined=NSImage(size:frame.size);combined.lockFocus();page.draw(in:frame)
        draw.draw(frame);combined.unlockFocus()
        check(!draw.noteFrame.isEmpty && !draw.noteFrame.intersects(bounds),"write the short math note directly on clear paper")
        try NSBitmapImageRep(data:combined.tiffRepresentation!)!.representation(using:.png,properties:[:])!.write(to:out.appendingPathComponent("formula-overlay.png"))
    }
    bar.clear()
    let base=sends,frame=display.frame
    let white=CGContext(data:nil,width:1200,height:800,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
    white.setFillColor(gray:1,alpha:1);white.fill(CGRect(x:0,y:0,width:1200,height:800))
    let paper=Paper(white.makeImage()!,in:frame,writingArea:display.visibleFrame)
    let rows=[Source.Line(text:"这是上面的另一个窗口",rect:CGRect(x:300,y:600,width:150,height:24)),.init(text:"验证码 123456",rect:CGRect(x:400,y:560,width:100,height:20)),.init(text:"缩放控制方差",rect:CGRect(x:450,y:230,width:130,height:20))]
    let dense=(0..<220).map{Source.Line(text:String(repeating:"整屏材料",count:28),rect:CGRect(x:30,y:$0*4,width:300,height:12))}
    let limited=ReadingScope.screenText(dense+[rows[2]],question:"下面的缩放有什么用？",in:frame)
    check(limited.lines.count<=120 && limited.quote.utf16.count<=12000 && limited.quote.contains(rows[2].text),"dense screens keep matches near the bottom within the model budget")
    var captures=0
    bar.prepareScope={ [weak bar] question,purpose in
        captures+=1
        bar?.readForQuestion(question,on:display,purpose:purpose){(ReadingScope.screenText(rows,question:question,in:frame),paper)}
    }
    bar.field.stringValue="";bar.ask();check(captures==0,"blank Return never reads the display")
    bar.field.stringValue="为什么要缩放？";bar.ask();bar.ask();until{sends>base}
    check(captures==1 && sends==base+1 && request?["screen"] as? Bool==true && request?["cropPng"]==nil && request?["lines"] as? [String]==[rows[0].text,rows[2].text],"one direct Return sends filtered screen OCR only, with no crop or second confirmation")
    let short:Object=["kind":"annotation","style":"none","lines":[2],"message":"除以标准差，可以控制方差。","steps":["先求标准差。","再将每个值除以它。"]]
    reply?(short,nil);bar.layer.displayIfNeeded()
    check(stored?["quote"] as? String=="","screen transcript stays out of history")
    check(!bar.canvas.drawMarks,"no unsolicited marks on a screen answer")
    check(bar.layer.isVisible && !bar.showingAnswer,"short steps go directly on blank paper")
    until{!bar.canvas.noteFrame.isEmpty}
    check(!bar.canvas.noteFrame.isEmpty && !bar.canvas.noteFrame.intersects(rows[2].rect),"write beside the relevant line, leaving it unobstructed")
    try snapshot("onscreen")
    let firstPlace=bar.canvas.noteFrame
    bar.choose(on:display){picked=$0}
    check(bar.layer.isVisible && bar.intersectsReader(firstPlace) && bar.canvas.noteFrame==firstPlace,"a handwritten note stays visible under the picker")
    bar.escape();bar.quoteAnswer()
    check(bar.quotedText==bar.canvas.answer?.body && captures==1 && sends==base+1,"whole handwritten answer can be cited without another screen read")
    bar.escape()
    var samples=0
    bar.samplePaper={_,_,done in samples+=1;done(paper)}
    let holdStart=ProcessInfo.processInfo.systemUptime
    bar.checkMovement();bar.checkMovement();bar.canvas.toolbar=frame;bar.layer.displayIfNeeded()
    check(bar.canvas.holdPosition && bar.canvas.noteFrame==firstPlace && bar.layer.isVisible,"keep the existing position from the first scroll event")
    until{samples==1}
    check(ProcessInfo.processInfo.systemUptime-holdStart>=4.95 && !bar.canvas.holdPosition,"recheck just once after five seconds and keep restored source coordinates")
    check(bar.anchored && bar.layer.isVisible && !bar.showingAnswer && bar.canvas.noteFrame==firstPlace,"repaint, drag and scroll at a document boundary keep the note in place")
    bar.canvas.toolbar=bar.bar.frame
    bar.togglePlacement();check(bar.showingAnswer && !bar.layer.isVisible,"move a handwritten reply into the panel")
    bar.togglePlacement();bar.toggleAnswer();check(!bar.layer.isVisible && !bar.showingAnswer,"hide screen writing independently")
    bar.toggleAnswer();check(bar.layer.isVisible && sends==base+1,"restore handwriting without another request")
    bar.field.stringValue="请在屏幕上加注释";bar.ask();until{sends>base+1}
    check(captures==2 && (request?["history"] as? [Object])?.count==2,"screen follow-up reads a fresh screen while keeping the conversation")
    reply?(short,nil)
    white.setFillColor(gray:0,alpha:1);white.fill(CGRect(x:0,y:0,width:1200,height:800))
    let changed=Paper(white.makeImage()!,in:frame,writingArea:display.visibleFrame)
    let held=bar.canvas.noteFrame,start=ProcessInfo.processInfo.systemUptime
    bar.samplePaper={_,_,done in done(changed)};bar.checkMovement()
    until{ProcessInfo.processInfo.systemUptime-start>=4}
    check(bar.layer.isVisible && bar.canvas.holdPosition && bar.canvas.noteFrame==held && !bar.showingAnswer,"ink stays at the original point during movement, even through step animation")
    bar.checkMovement();until{!bar.anchored}
    let elapsed=ProcessInfo.processInfo.systemUptime-start
    check(elapsed>=4.95 && elapsed<7,"additional movement does not restart the five-second timer")
    check(!bar.layer.isVisible && !bar.showingAnswer && bar.collapsed,"real movement clears stale ink without popping open the panel")
    bar.toggleAnswer();check(bar.showingAnswer && sends==base+2,"expand the preserved answer after moving the page")
    bar.samplePaper=nil
    bar.field.stringValue="看下一页";bar.ask();bar.field.stringValue="还在改草稿";until{!bar.anchored}
    check(sends==base+2 && bar.field.stringValue=="还在改草稿","a changed draft cancels the screen submission")
    bar.ask();bar.connected=false;bar.connected=true;until{!bar.anchored}
    check(sends==base+2 && bar.field.stringValue=="还在改草稿","reconnecting during OCR never sends the old request")
    bar.field.stringValue="只在对话框回答";bar.ask();until{sends>base+2};reply?(short,nil)
    check(!bar.layer.isVisible && bar.showingAnswer,"an explicit panel request overrides automatic handwriting")
    var lesson:Object?
    bar.send={sends+=1;lesson=$0;reply=$1}
    bar.apply(WorkspaceAppearance("appearance:newyear:0")!);bar.toggleAnswer();try snapshot("screen-folded")
    check(!lessonButton.isHidden && lessonButton.isEnabled && bar.collapsed,"send to Whyboard is available on a folded screen answer")
    lessonButton.performClick(nil);bar.sendLesson()
    check(sends==base+4 && bar.generating && lesson?["quote"] as? String==rows[2].text && (lesson?["previousTurn"] as? String)?.contains("除以标准差")==true && lesson?["cropPng"]==nil,"send just the current turn and matched source line once, without other windows")
    reply?(["saved":true],nil);lesson=nil
    let draft=bar.field.currentEditor() as! NSTextView
    replaceDraft("讲解屏幕内容",in:draft)
    check(remove.accessibilityLabel()=="清除本轮问答" && !remove.isHidden,"a folded screen answer has a direct clear button")
    let savedQuestion=stored?["text"] as? String
    remove.performClick(nil);try snapshot("cleared-answer")
    check(bar.current==nil && !bar.collapsed && bar.canvas.answer==nil && bar.bar.frame.height==50 && !bar.layer.isVisible && draft.string=="讲解屏幕内容" && remove.isHidden,"clear the whole turn and leave the new draft in place")
    check(bar.recentMenu() != nil && savedQuestion=="只在对话框回答" && stored?["text"] as? String==savedQuestion && sends==base+4,"clearing the answer does not delete history or send another question")
    lessonButton.performClick(nil);until{lessonButton.accessibilityLabel()=="确认发送文字"}
    check(lesson==nil && !bar.generating,"direct lesson without a selection previews the scope before sending screen text")
    try snapshot("screen-confirm")
    lessonButton.performClick(nil)
    check(lesson?["quote"] as? String==[rows[0].text,rows[2].text].joined(separator:"\n") && lesson?["question"] as? String=="讲解屏幕内容" && lesson?["cropPng"]==nil,"confirmed screen lesson contains filtered text only")
    reply?(["saved":true],nil);bar.clear()
    lesson=nil;bar.sendLesson();until{lessonButton.accessibilityLabel()=="确认发送文字"}
    bar.moved();bar.sendLesson();until{lessonButton.accessibilityLabel()=="确认发送文字"}
    check(lesson==nil && !bar.generating,"moving before confirmation requires a fresh screen and another explicit confirmation")
    bar.escape();bar.field.stringValue="这里说的是什么？";bar.ask();until{lesson?["op"] as? String=="model"}
    reply?(["kind":"annotation","style":"none","lines":[Int](),"message":"请指出要讲解的那一行。"],nil)
    bar.sendLesson()
    let fallback=lesson?["quote"] as? String ?? ""
    check(fallback.contains("这里说的是什么？") && !fallback.contains(rows[0].text) && !fallback.contains(rows[2].text) && lesson?["previousTurn"]==nil,"without a target, forward only the latest question and answer")
    reply?(["saved":true],nil)
    check(!remove.isHidden && bar.showingAnswer,"the same clear button is available with an expanded answer")
    remove.performClick(nil);lesson=nil;bar.field.stringValue="新的问题";bar.ask();until{lesson?["op"] as? String=="model"}
    check(((lesson?["request"] as? Object)?["history"] as? [Object])?.isEmpty==true,"the next question after clearing gets no prior conversation")
    reply?(short,nil);bar.checkMovement();remove.performClick(nil)
    check(!bar.layer.isVisible && !bar.canvas.holdPosition && bar.current==nil,"clear immediately dismisses held handwriting and cancels its timer")
    let longSteps=[#"把条件 $\partial L/\partial q=0$ 代入欧拉–拉格朗日方程，得到 $$\frac{d}{dt}\left(\frac{\partial L}{\partial \dot q}\right)=0$$"#,
                   #"括号里的量就是广义动量 $p=\partial L/\partial \dot q$，它的时间导数为零，所以沿运动轨迹保持不变。"#]
    let detailed:Object=["kind":"annotation","style":"none","lines":[1],"message":"守恒量是从运动方程里读出来的。","steps":longSteps]
    let conservation=ReadingScope(source:scope.source,location:"",lines:[.init(text:"L 不显含坐标 q，所以 p 是守恒量。",rect:bounds)])
    bar.select(conservation,on:display);bar.field.stringValue="怎么突然冒出来一个守恒量";bar.ask();reply?(detailed,nil)
    check(bar.showingAnswer && bar.canvas.answer?.steps==longSteps && !bar.layer.isVisible,"long conservation-law steps open intact in the answer panel")
    until{bar.formula?.rendered==true};try saveFormula("conservation")
    var typeset:Bool?
    bar.formula?.evaluateJavaScript("document.querySelectorAll('li .katex').length===3 && document.querySelectorAll('.katex-error').length===0"){value,_ in typeset=value as? Bool}
    until{typeset != nil};check(typeset==true,"typeset both long steps including the displayed derivative")
    let full=bar.canvas.answer!.explanation
    let note=root.subviews.compactMap{$0 as? NSButton}.first{$0.accessibilityLabel()=="记入笔记"}!
    check(!note.isHidden && note.frame.maxY<bar.formula!.frame.minY,"save action stays below the answer")
    let beforeNote=sends;bar.field.stringValue="下一问的草稿";note.performClick(nil);bar.saveNote()
    check(sends==beforeNote+1 && lesson?["op"] as? String=="note" && lesson?["answer"] as? String==full && lesson?["question"] as? String=="怎么突然冒出来一个守恒量" && lesson?.count==5,"one click shares just the completed question and answer, never the draft, image or OCR")
    reply?(nil,"网络断开");check(note.isEnabled && bar.field.stringValue=="下一问的草稿","failed save keeps the answer and can be retried")
    note.performClick(nil);reply?(["saved":true,"title":"广义动量","created":true],nil)
    check(!note.isEnabled && note.accessibilityLabel()=="已记入" && bar.field.stringValue=="下一问的草稿","saved note disables repeat clicks without changing the draft")
    lesson=nil;bar.field.stringValue="为什么是广义动量？";bar.ask()
    let followHistory=(lesson?["request"] as? Object)?["history"] as? [Object]
    check(followHistory?.last?["content"] as? String==full && stored?["ai"] as? String==full,"follow-up and local history keep the whole formula")
    reply?(detailed,nil);bar.toggleAnswer();check(note.isEnabled && !note.isHidden,"a new folded answer can be saved separately")
    note.performClick(nil);let lateNote=reply
    bar.clear();lesson=nil
    lateNote?(["saved":true,"title":"旧主题"],nil);check(note.isHidden && bar.current==nil,"late note completion cannot restore a cleared answer")
    var boundary=detailed;boundary["message"]=String(repeating:"推导",count:100);boundary["steps"]=[String(repeating:"📝",count:898)]
    check(Annotation(boundary,scope:conservation)?.explanation.utf16.count==2000,"accept the complete 2000-unit history entry")
    boundary["steps"]=[String(repeating:"📝",count:898)+"字"]
    check(Annotation(boundary,scope:conservation)==nil,"reject a reply that would break the following turn")
    bar.prepareScope={_,_ in}
    bar.select(ordinary,on:display);bar.field.stringValue=""
    check(bar.hasUnsentContent,"an unsent selection blocks an update without a typed question")
    bar.field.stringValue="解释这句话"
    bar.sendLesson()
    check(bar.processing,"generation prevents update exit")
    check(bar.generating && lesson?["quote"] as? String=="普通文字" && lesson?["cropPng"]==nil,"background lesson defaults to OCR without the source image")
    reply?(nil,"连接失败，请重试。")
    check(!bar.generating && bar.field.stringValue=="解释这句话" && bar.current?.id==ordinary.id,"failed background lesson retains the question and selection")
    bar.sendLesson();bar.toggleBubble();reply?(["saved":true],nil);until{!bar.animating}
    check(!bar.processing && !bar.hasUnsentContent && bar.reading,"saved lesson allows confirmed update but keeps automatic update idle")
    let notice=NSApp.windows.first{window in window.isVisible && window.contentView?.subviews.contains(where:{($0 as? NSTextField)?.stringValue.contains("讲解已生成")==true})==true}
    check(notice?.ignoresMouseEvents==true && bar.bubble.isVisible && !bar.bar.isVisible,"a folded reader shows a click-through completion message without expanding")
    bar.setWorkspaceHidden(true)
    check(notice?.isVisible==false,"fullscreen also hides the completion message")
    bar.hide()
    testDocumentClick(on:display)
    try testHistoryFollowUp(on:display,live:ordinary)
}

import AppKit
import WebKit

private let barWidth:CGFloat=500

// Read-only, bundled KaTeX. No model text is interpolated into executable JS or HTML.
final class FormulaView:WKWebView,WKNavigationDelegate {
    var theme:WorkspaceAppearance? {didSet{updateColors()}}
    private func updateColors(){
        guard loaded,let theme else {return}
        callAsyncJavaScript("document.body.style.background=paper;document.body.style.color=ink",arguments:["paper":"#"+theme.paper,"ink":"#"+theme.ink],in:nil,in:.page,completionHandler:nil)
    }
    private var loaded=false
    private var payload:Object=[:]
    private var version=0
    private(set) var contentHeight:CGFloat=0
    var onResize:(()->Void)?
    var hasContent:Bool {!payload.isEmpty}
    private(set) var preferredWidth=barWidth
    private(set) var latex=""
    private(set) var rendered=false
    init(){
        let config=WKWebViewConfiguration();config.websiteDataStore = .nonPersistent()
        super.init(frame:CGRect(x:0,y:0,width:barWidth-36,height:96),configuration:config)
        navigationDelegate=self;underPageBackgroundColor = .clear
        if let url=Bundle.main.url(forResource:"formula",withExtension:"html",subdirectory:"Formula") {
            loadFileURL(url,allowingReadAccessTo:url.deletingLastPathComponent())
        }
    }
    required init?(coder:NSCoder){fatalError()}
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){loaded=true;updateColors();render()}
    func previewQuote(_ text:String){
        let message="引用："+text
        guard payload["message"] as? String != message else {return}
        toolTip=text
        display("",message:message,compact:true)
    }
    func display(_ text:String,message:String="",steps:[String]=[],diagram:Annotation.Diagram?=nil,question:String="",answer:String="",quote:String="",compact:Bool=false){
        latex=text;rendered=false;contentHeight=0
        let dense=text.components(separatedBy:"\\\\").count>=3 || message.count+steps.joined().count+quote.count+answer.count>150
        preferredWidth=dense ? 640 : barWidth
        if !compact,let display=window?.screen {frame.size.width=min(preferredWidth,display.visibleFrame.width-16)-36}
        payload=[:]
        if !text.isEmpty || !message.isEmpty || !question.isEmpty || !answer.isEmpty || !quote.isEmpty {
            payload=["source":text,"message":message,"steps":steps,"question":question,"answer":answer,"quote":quote,"compact":compact]
            if let diagram,diagram.valid,let data=try? JSONEncoder().encode(diagram) {payload["diagram"]=try? JSONSerialization.jsonObject(with:data)}
        }
        render()
    }
    private func render(){
        guard loaded else {return}
        version+=1;let ticket=version
        callAsyncJavaScript("return await displayAnswer(content)",arguments:["content":payload],in:nil,in:.page){[weak self] value in
            guard let self,self.version==ticket,self.hasContent,case .success(let size)=value,let height=size as? NSNumber else {return}
            self.contentHeight=CGFloat(height.doubleValue);self.rendered=true;self.onResize?()
        }
    }
}

private extension NSScreen {
    // visibleFrame can still reserve the Dock strip in another app's full-screen Space.
    // Manual placement uses the whole display below the menu bar and camera housing.
    var readerBounds:CGRect {
        var bounds=frame
        bounds.size.height=min(visibleFrame.maxY,frame.maxY-safeAreaInsets.top)-frame.minY
        return bounds
    }
}

private func fitted(_ rect:CGRect,in frame:CGRect)->CGRect {
    CGRect(x:max(frame.minX,min(rect.minX,frame.maxX-rect.width)),y:max(frame.minY,min(rect.minY,frame.maxY-rect.height)),width:rect.width,height:rect.height)
}

final class ReadingPanel:NSPanel {
    var coversDisplay=false
    override func constrainFrameRect(_ frameRect:NSRect,to screen:NSScreen?)->NSRect {
        guard !coversDisplay,let screen else {return frameRect}
        return fitted(frameRect,in:screen.readerBounds)
    }
    func updateLevel(){
        // Keep the drag handle reachable if deliberately parked over the Dock.
        let overlapsDock=screen.map{!$0.visibleFrame.contains(frame)} ?? false
        let target=NSWindow.Level(rawValue:(overlapsDock ? Int(CGWindowLevelForKey(.dockWindow)) : NSWindow.Level.floating.rawValue)+1)
        if level != target {level=target}
    }
    override var canBecomeKey:Bool { true }
    var escape:(()->Void)?
    override func cancelOperation(_ sender:Any?){escape?()}
}

// AppKit may update marked text several times before notifying NSTextFieldDelegate.
private final class QuestionEditor:NSTextView {
    var compositionChanged:(()->Void)?
    override func setMarkedText(_ string:Any,selectedRange:NSRange,replacementRange:NSRange){
        super.setMarkedText(string,selectedRange:selectedRange,replacementRange:replacementRange)
        compositionChanged?()
    }
    override func keyDown(with event:NSEvent){
        if (event.keyCode==36 || event.keyCode==76),event.modifierFlags.contains(.shift),!hasMarkedText() {
            insertText("\n",replacementRange:selectedRange());return
        }
        super.keyDown(with:event)
    }
}

// Draw the same white glass in the button and in the stretching panel. Coordinates
// are relative to the top left, including for AppKit's non-flipped content view.
private func drawReaderGlass(in rect:CGRect,flipped:Bool,opacity:CGFloat){
    guard let ctx=NSGraphicsContext.current?.cgContext else {return}
    let depth=min(opacity,1-opacity),base=max(0.01,opacity)
    let radius=min(24,rect.height/2)
    ctx.saveGState();defer{ctx.restoreGState()}
    ctx.addPath(CGPath(roundedRect:rect,cornerWidth:radius,cornerHeight:radius,transform:nil));ctx.clip()
    ctx.translateBy(x:rect.minX,y:flipped ? rect.minY : rect.maxY)
    ctx.scaleBy(x:rect.width,y:flipped ? rect.height : -rect.height)
    let space=CGColorSpaceCreateDeviceGray()
    let stops:[CGFloat]=[1,base+0.16*depth,1,base-0.20*depth,1,base-0.36*depth,1,base+0.18*depth]
    let body=CGGradient(colorSpace:space,colorComponents:stops,locations:[0,0.42,0.72,1],count:4)!
    ctx.drawLinearGradient(body,start:.zero,end:CGPoint(x:0,y:1),options:[])
    guard depth>0 else {return}
    // Two soft reflections leave the middle clear. Neither traces the perimeter.
    func light(_ x:CGFloat,_ y:CGFloat,_ width:CGFloat,_ height:CGFloat,_ strength:CGFloat){
        let gradient=CGGradient(colorSpace:space,colorComponents:[1,strength*depth,1,0],locations:[0,1],count:2)!
        ctx.saveGState();ctx.translateBy(x:x,y:y);ctx.scaleBy(x:width,y:height)
        ctx.drawRadialGradient(gradient,startCenter:.zero,startRadius:0,endCenter:.zero,endRadius:1,options:[])
        ctx.restoreGState()
    }
    light(0.28,0.155,0.31,0.125,1.36)
    light(0.77,0.84,0.32,0.16,0.84)
}

// Draw the entire surface in the transparent window. A behind-window
// NSVisualEffectView can composite a rectangular backdrop outside its layer mask.
private final class BarSurface:NSView {
    var paper:NSColor? {didSet{needsDisplay=true}}
    var glassOpacity:CGFloat=0.5 {didSet{needsDisplay=true}}
    var reveal:CGRect? {didSet{needsDisplay=true}}
    var opacity:CGFloat=1
    override var isOpaque:Bool {false}
    override var mouseDownCanMoveWindow:Bool {true}
    override func viewDidChangeEffectiveAppearance(){super.viewDidChangeEffectiveAppearance();needsDisplay=true}
    override func draw(_ dirtyRect:NSRect){
        NSColor.clear.setFill();dirtyRect.fill(using:.copy)
        let dark=effectiveAppearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua
        if let reveal,opacity<1 {
            drawReaderGlass(in:reveal,flipped:isFlipped,opacity:glassOpacity)
            if opacity==0 {return}
        }
        let rect=(reveal ?? bounds).insetBy(dx:0.5*opacity,dy:0.5*opacity)
        let radius=min(24,rect.height/2)
        let shape=NSBezierPath(roundedRect:rect,xRadius:radius,yRadius:radius)
        (paper ?? (dark ? WorkspaceAppearance.color("0c1b22") : WorkspaceAppearance.color("fffdf5"))).withAlphaComponent(opacity).setFill()
        shape.fill()
        // Keep the reading surface opaque under text, with a soft reflection above it.
        NSGraphicsContext.saveGraphicsState();shape.addClip()
        let shine=NSColor.white.withAlphaComponent((dark ? 0.14 : 0.65)*opacity)
        NSGradient(starting:shine,ending:.white.withAlphaComponent(0))?.draw(from:CGPoint(x:0,y:rect.maxY),to:CGPoint(x:0,y:rect.maxY-22),options:[])
        NSGraphicsContext.restoreGraphicsState()
        NSColor.labelColor.withAlphaComponent((dark ? 0.16 : 0.13)*opacity*opacity).setStroke();shape.stroke()
    }
}

// System tooltips can stay silent in a nonactivating panel over another app.
// Share one mouse-transparent hint; never make it key or steal the field editor.
private final class ButtonHints {
    var theme:WorkspaceAppearance? {didSet{if panel.isVisible {show()}}}
    private let panel=NSPanel(contentRect:.zero,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    private let label=NSTextField(labelWithString:"")
    private weak var current:BarButton?
    private var pending:DispatchWorkItem?
    init(){
        panel.isOpaque=false;panel.backgroundColor = .clear;panel.ignoresMouseEvents=true;panel.hidesOnDeactivate=false
        panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle];panel.animationBehavior = .none
        panel.level = .popUpMenu;panel.hasShadow=true
        let background=NSView();background.wantsLayer=true;background.layer?.cornerRadius=8
        panel.contentView=background;background.addSubview(label)
        label.font = .systemFont(ofSize:12);label.alignment = .center
    }
    func enter(_ button:BarButton){
        dismiss();current=button
        let work=DispatchWorkItem{[weak self] in self?.show()}
        pending=work;DispatchQueue.main.asyncAfter(deadline:.now()+0.3,execute:work)
    }
    func dismiss(_ button:BarButton?=nil){
        guard button==nil || current===button else {return}
        pending?.cancel();pending=nil;current=nil;panel.orderOut(nil)
    }
    func refresh(_ button:BarButton){if current===button && panel.isVisible {show()}}
    private func show(){
        guard let button=current,!button.isHiddenOrHasHiddenAncestor,!button.hint.isEmpty,
              let window=button.window,window.isVisible,let screen=window.screen else {dismiss();return}
        let anchor=window.convertToScreen(button.convert(button.bounds,to:nil))
        let bounds=screen.readerBounds.insetBy(dx:5,dy:5)
        label.stringValue=button.hint
        let width=min(bounds.width,ceil(label.intrinsicContentSize.width)+22)
        let y=anchor.minY-34>=bounds.minY ? anchor.minY-34 : anchor.maxY+6
        panel.appearance=window.effectiveAppearance
        let ink=WorkspaceAppearance.color(theme?.ink ?? "494840")
        let paper=WorkspaceAppearance.color(theme?.paper ?? "fffdf5")
        // Dark palettes use a pale tint of the theme's ink for the floating hint.
        let dark=theme?.dark==true
        let background=panel.contentView?.layer
        background?.backgroundColor=(dark ? ink.blended(withFraction:0.72,of:.white) ?? .white : paper).cgColor
        label.textColor=dark ? paper : ink
        background?.borderWidth=1;background?.borderColor=label.textColor?.withAlphaComponent(0.2).cgColor
        panel.setFrame(fitted(CGRect(x:round(anchor.midX-width/2),y:y,width:width,height:28),in:bounds),display:true)
        label.frame=CGRect(x:6,y:6,width:width-12,height:16)
        panel.orderFrontRegardless()
    }
}

private final class BarButton:NSButton {
    weak var hints:ButtonHints?
    var hint="" {didSet{if hint != oldValue {setAccessibilityHelp(hint);hints?.refresh(self)}}}
    override var isHidden:Bool {didSet{if isHidden {hovered=false;hints?.dismiss(self)}}}
    var accent:NSColor? {didSet{needsDisplay=true}}
    var primary=false
    var orb=false
    var markTheme:WorkspaceAppearance? {didSet{needsDisplay=true}}
    var markExpansion:CGFloat=1 {didSet{needsDisplay=true}}
    var floatingAmount:CGFloat=0 {didSet{needsDisplay=true}}
    var glassOpacity:CGFloat? {didSet{needsDisplay=true}}
    var onDrag:((NSWindow,CGPoint,CGPoint)->Void)?
    private var press:(screen:CGPoint,origin:CGPoint)?
    private var dragging=false
    override var mouseDownCanMoveWindow:Bool {false}
    override func acceptsFirstMouse(for event:NSEvent?)->Bool {orb || super.acceptsFirstMouse(for:event)}
    override func mouseDown(with event:NSEvent){
        hints?.dismiss(self)
        guard orb,let window else {super.mouseDown(with:event);return}
        press=(window.convertPoint(toScreen:event.locationInWindow),window.frame.origin)
        dragging=false;isHighlighted=true;needsDisplay=true
    }
    override func mouseDragged(with event:NSEvent){
        guard orb,let press,let window else {super.mouseDragged(with:event);return}
        let pointer=window.convertPoint(toScreen:event.locationInWindow)
        let dx=pointer.x-press.screen.x,dy=pointer.y-press.screen.y
        guard dragging || hypot(dx,dy)>=4 else {return}
        dragging=true;onDrag?(window,CGPoint(x:press.origin.x+dx,y:press.origin.y+dy),pointer)
    }
    override func mouseUp(with event:NSEvent){
        guard orb,press != nil else {super.mouseUp(with:event);return}
        press=nil;isHighlighted=false;needsDisplay=true
        if !dragging && bounds.contains(convert(event.locationInWindow,from:nil)) {sendAction(action,to:target)}
        dragging=false
    }
    var processing=false {didSet{needsDisplay=true}}
    override func viewDidChangeEffectiveAppearance(){super.viewDidChangeEffectiveAppearance();needsDisplay=true}
    private var hovered=false {didSet{needsDisplay=true}}
    override func viewDidMoveToWindow(){
        super.viewDidMoveToWindow()
        // Install once on attachment. inVisibleRect follows resizes without a rebuild.
        guard window != nil,!trackingAreas.contains(where:{$0.owner===self && $0.options.contains(.activeAlways)}) else {return}
        addTrackingArea(NSTrackingArea(rect:.zero,options:[.mouseEnteredAndExited,.activeAlways,.inVisibleRect],owner:self,userInfo:nil))
    }
    override func mouseEntered(with event:NSEvent){hovered=true;if press==nil {hints?.enter(self)}}
    override func mouseExited(with event:NSEvent){hovered=false;hints?.dismiss(self)}
    override func draw(_ dirtyRect:NSRect){
        let dark=effectiveAppearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua
        let action=accent ?? (dark ? WorkspaceAppearance.color("a6dcea") : WorkspaceAppearance.color("ffd335"))
        if orb {
            let ink=markTheme.map{WorkspaceAppearance.color($0.ink)} ?? .labelColor
            // Both windows use a fixed 38 pt hit area. Scale only the path, so
            // tracking-area changes and pixel rounding can't step the stroke size.
            let size=28+6*markExpansion
            let w=NSBezierPath();w.lineWidth=size*0.088;w.lineJoinStyle = .round;w.lineCapStyle = .round
            for (i,p) in [CGPoint(x:0.17,y:0.30),CGPoint(x:0.30,y:0.70),CGPoint(x:0.485,y:0.36),CGPoint(x:0.625,y:0.70),CGPoint(x:0.83,y:0.30)].enumerated(){
                let pt=CGPoint(x:bounds.midX+(p.x-0.5)*size,y:bounds.midY+(p.y-0.5)*size)
                if i==0 {w.move(to:pt)}else{w.line(to:pt)}
            }
            if floatingAmount>0 {
                if let glassOpacity {drawReaderGlass(in:bounds,flipped:isFlipped,opacity:glassOpacity)}
                ((markTheme?.dark ?? dark) ? NSColor.black : .white).withAlphaComponent(0.9*floatingAmount).setStroke()
                w.lineWidth+=2;w.stroke();w.lineWidth-=2
            }
            ink.withAlphaComponent(isHighlighted ? 0.9 : 1).setStroke();w.stroke()
            if processing {action.withAlphaComponent(floatingAmount).setFill();NSBezierPath(ovalIn:NSRect(x:bounds.maxX-10,y:2,width:8,height:8)).fill()}
            return
        }
        let shape=NSBezierPath(roundedRect:bounds,xRadius:16,yRadius:16)
        if primary {action.withAlphaComponent(isEnabled ? 1 : 0.55).setFill();shape.fill()}
        if isEnabled && (hovered || isHighlighted) {
            (primary ? NSColor.black : .labelColor).withAlphaComponent(isHighlighted ? 0.15 : 0.07).setFill();shape.fill()
        }
        super.draw(dirtyRect)
    }
}

private final class TextRows:NSView {override var isFlipped:Bool {true}}

final class ReadingBar:NSObject,NSTextFieldDelegate,NSWindowDelegate {
    private let hints=ButtonHints()
    let bar=ReadingPanel(contentRect:NSRect(x:0,y:0,width:barWidth,height:50),styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    let bubble=ReadingPanel(contentRect:NSRect(x:0,y:0,width:38,height:38),styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    let layer=ReadingPanel(contentRect:.zero,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    private let selectionPanel=ReadingPanel(contentRect:.zero,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    let picker=ScreenRegionPicker()
    var picking:Bool {picker.pick != nil}
    private var scanning=false
    private let notice=NSPanel(contentRect:NSRect(x:0,y:0,width:240,height:32),styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    private let caption=NSTextField(labelWithString:"")
    private var noticeID=0
    private(set) var workspaceHidden=false
    private var restorePanel:ReadingPanel?
    let canvas=AnnotationView()
    let field=NSTextField()
    private let questionEditor=QuestionEditor()
    private let row=NSView()
    private let lineHeight:CGFloat=23
    private let secondary=NSColor(name:nil){ appearance in
        appearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua ? NSColor(srgbRed:0.72,green:0.79,blue:0.80,alpha:1) : NSColor(srgbRed:0.4,green:0.39,blue:0.35,alpha:1)
    }
    private let status=NSTextField(labelWithString:"")
    private let review=BarButton(),scroll=NSScrollView()
    private let excerpt=NSImageView(),recentButton=BarButton()
    private let removeSelection=BarButton()
    private var composing:Bool {(bar.firstResponder as? NSTextView)?.hasMarkedText()==true}
    private(set) var historyView:FormulaView?
    private(set) var anchored=false
    var showingExcerpt:Bool {!excerpt.isHidden && excerpt.image != nil}
    var showingAnswer:Bool {formula?.isHidden==false && formula?.hasContent==true}
    let attachment=NSButton(checkboxWithTitle:"附框选图",target:nil,action:nil)
    private(set) var formula:FormulaView?
    private var transcription:String? {
        guard let text=formula?.latex,!text.isEmpty else {return nil}
        return text
    }
    var pasteboard=NSPasteboard.general
    private var attaching:Bool {current?.crop != nil && attachment.state == .on}
    private(set) var corrections=[NSTextField]()
    private var editing:Bool {!corrections.isEmpty}
    private let pickButton=BarButton(),submit=BarButton(),fold=BarButton(),unfold=BarButton()
    private let lesson=BarButton()
    private let note=BarButton()
    private let cite=BarButton(),removeQuote=BarButton()
    private(set) var quotePreview:FormulaView?
    private var quotes=[String:String]()
    private var quoteKey:String {recallIndex.map{entries[$0].id} ?? "live"}
    var quotedText:String? {quotes[quoteKey]}
    private var quotedScope:ReadingScope? {
        guard let text=quotedText else {return nil}
        return ReadingScope(source:current?.source ?? Source(title:"伴读回答",url:nil),location:current?.location ?? "",lines:[.init(text:text,rect:.zero)],fromReader:true)
    }
    private var noteID=UUID(),noteTopic="",noteResult=""
    private var savingNote=false
    private let disclosure=BarButton(),placement=BarButton()
    private(set) var collapsed=false
    private var onPaper=false
    private(set) var generating=false {didSet{refreshAction()}}
    private let spinner=NSProgressIndicator()
    private var theme:WorkspaceAppearance?
    func setBubbleTransparency(_ percent:Int){
        let opacity=1-CGFloat(BubbleTransparency.read(percent))/100
        unfold.glassOpacity=opacity
        (bar.contentView as? BarSurface)?.glassOpacity=opacity
    }
    func apply(_ theme:WorkspaceAppearance){
        self.theme=theme
        hints.theme=theme
        (bar.contentView as? BarSurface)?.paper=WorkspaceAppearance.color(theme.paper)
        caption.layer?.backgroundColor=WorkspaceAppearance.color(theme.paper).cgColor
        caption.textColor=WorkspaceAppearance.color(theme.ink)
        for button in [submit,fold,unfold] {button.accent=WorkspaceAppearance.color(theme.action)}
        for button in [fold,unfold] {button.markTheme=theme}
        formula?.theme=theme
        historyView?.theme=theme
        quotePreview?.theme=theme
        canvas.paused=theme.paused
        if theme.paused {finishFold();finishResize()}
        picker.selectionInk=WorkspaceAppearance.color(theme.action)
        refreshAction()
        if canvas.answer != nil {statusText(status.stringValue)}
    }
    private var originalPosition:CGPoint?
    private var manuallyPlaced=false
    private var placing=false
    private var history=[Object]()
    private var lastTurn:(id:String,session:String)?
    var recall:()throws->[LocalStore.Entry] = {[]}
    private var entries=[LocalStore.Entry]()
    private(set) var recallIndex:Int?
    private var beforeRecall:CGRect?
    private var liveDraft="",recallDrafts=[String:String]()
    private var recallHistory=[Object]()
    private var recallCollapsed=false
    private var generation=0
    private var busy=false {didSet{refreshAction()}}
    private var monitors=[Any]()
    private var movementCheck:UUID? {didSet{canvas.holdPosition=movementCheck != nil}}
    private var messageID=0
    private var connectionRevision=0
    var connected=false {didSet{if oldValue != connected {connectionRevision+=1};refreshAction()}}
    var embedded=false {didSet{refreshAction()}}
    var pairing=false {didSet{refreshAction()}}
    var cancelPairing:()->Void = {}
    private(set) var permissionIssue=false {didSet{refreshAction()}}
    var selectRegion:()->Void = {}
    enum Purpose {case question,lesson}
    var prepareScope:(String,Purpose)->Void = {_,_ in}
    private var confirmingScreen:Bool {current?.wholeScreen==true && canvas.answer==nil && anchored && !busy && screenPreview}
    private var screenPreview=false
    var samplePaper:((ReadingScope,NSScreen,@escaping(Paper?)->Void)->Void)?
    var connect:()->Void = {}
    var save:(Object,@escaping(Bool)->Void)->Void = {_,done in done(false)}
    var send:(Object,@escaping Reply)->Void = {_,_ in}
    var visible:Bool {bar.isVisible || bubble.isVisible || picking || scanning || busy}
    var screen:NSScreen {NSScreen.screens.first{$0.frame.contains(NSEvent.mouseLocation)} ?? NSScreen.main!}
    var current:ReadingScope? {canvas.scope}
    private var savedLessonScope:String?
    var processing:Bool { busy || scanning || generating || savingNote || pairing }
    var hasUnsentContent:Bool {
        composing || editing || picking || attaching || !quotes.isEmpty || !liveDraft.isEmpty || !recallDrafts.isEmpty || !(field.currentEditor()?.string ?? field.stringValue).isEmpty ||
            (current != nil && canvas.answer == nil && current?.id != savedLessonScope)
    }
    var reading:Bool { current != nil || recallIndex != nil || bar.isKeyWindow || permissionIssue }
    init(monitorMovement:Bool=true){
        super.init()
        for window in [bar,bubble,layer,selectionPanel] {
            window.isOpaque=false;window.backgroundColor = .clear;window.hidesOnDeactivate=false
            window.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
            window.isReleasedWhenClosed=false;window.animationBehavior = .none
            window.escape={ [weak self] in self?.escape() }
        }
        layer.coversDisplay=true;layer.level = .floating;layer.hasShadow=false;layer.ignoresMouseEvents=true;layer.contentView=canvas
        selectionPanel.coversDisplay=true;selectionPanel.level = .screenSaver;selectionPanel.hasShadow=false;selectionPanel.contentView=picker
        bar.level=NSWindow.Level(rawValue:NSWindow.Level.floating.rawValue+1)
        bubble.level=bar.level;bubble.hasShadow=false;bubble.delegate=self
        notice.isOpaque=false;notice.backgroundColor = .clear;notice.hidesOnDeactivate=false;notice.ignoresMouseEvents=true
        notice.collectionBehavior=bar.collectionBehavior;notice.level=bar.level;notice.animationBehavior = .none
        caption.wantsLayer=true;caption.layer?.cornerRadius=14;caption.layer?.masksToBounds=true
        caption.layer?.backgroundColor=NSColor.windowBackgroundColor.cgColor;caption.font = .systemFont(ofSize:13)
        caption.alignment = .center;caption.lineBreakMode = .byTruncatingTail
        let backing=NSView(frame:notice.contentView!.bounds);backing.wantsLayer=true;backing.layer?.cornerRadius=15
        notice.contentView=backing;backing.addSubview(caption)
        unfold.orb=true;unfold.markExpansion=0;unfold.floatingAmount=1;unfold.glassOpacity=0.5;unfold.isBordered=false;unfold.title="";unfold.frame=bubble.contentView!.bounds
        for b in [unfold,fold,recentButton,pickButton,submit,lesson,disclosure,placement,review,removeSelection,note,cite,removeQuote] {b.hints=hints}
        unfold.target=self;unfold.action=#selector(toggleBubble);unfold.hint="展开伴读  ⌥⇧W";unfold.setAccessibilityLabel("展开伴读")
        bubble.contentView=unfold
        bar.isMovableByWindowBackground=true;bar.hasShadow=true;bar.delegate=self
        let root=BarSurface(frame:bar.contentView!.bounds)
        root.wantsLayer=true;root.layerContentsRedrawPolicy = .duringViewResize
        bar.contentView=root
        row.frame=root.bounds;row.autoresizingMask=[.minYMargin,.width];root.addSubview(row)
        func button(_ b:BarButton,_ x:CGFloat,_ icon:String,_ label:String,_ action:Selector){
            b.frame=NSRect(x:x,y:8,width:34,height:34);b.isBordered=false;b.title="";b.hint=label;b.setAccessibilityLabel(label)
            b.image=NSImage(systemSymbolName:icon,accessibilityDescription:label)?.withSymbolConfiguration(.init(pointSize:16,weight:.medium))
            b.target=self;b.action=action;b.contentTintColor = .labelColor;b.font = .systemFont(ofSize:13,weight:.medium)
            b.autoresizingMask=x>100 ? [.minXMargin,.minYMargin] : [.minYMargin]
            row.addSubview(b)
        }
        button(fold,8,"circle","收起为悬浮 W  ⌥⇧W",#selector(toggleBubble));fold.orb=true
        fold.frame=CGRect(x:6,y:6,width:38,height:38)
        for orb in [fold,unfold] {
            orb.hint+=" · 按住拖动"
            orb.onDrag={ [weak self] window,origin,point in self?.drag(window,to:origin,pointer:point) }
        }
        button(recentButton,barWidth-126,"clock.arrow.circlepath","最近 10 条问答  ⌥↑",#selector(showRecent))
        button(pickButton,barWidth-86,"viewfinder","框选原文或伴读回答  ⌥⇧S",#selector(pick))
        button(submit,barWidth-42,"arrow.up","发送  ↩",#selector(ask))
        button(lesson,barWidth-166,"envelope","发送到 Whyboard",#selector(sendLesson))
        submit.primary=true;submit.contentTintColor = .black
        spinner.frame=NSRect(x:barWidth-33,y:17,width:16,height:16);spinner.style = .spinning;spinner.controlSize = .small
        spinner.isDisplayedWhenStopped=false;spinner.autoresizingMask=[.minXMargin,.minYMargin];row.addSubview(spinner)
        field.frame=NSRect(x:54,y:13,width:312,height:lineHeight);field.isBezeled=false;field.drawsBackground=false;field.focusRingType = .none;field.autoresizingMask=[.width]
        field.font = NSFont(name:"PingFangSC-Light",size:16) ?? .systemFont(ofSize:16)
        field.usesSingleLineMode=false;field.cell?.wraps=true;field.lineBreakMode = .byWordWrapping;field.cell?.sendsActionOnEndEditing=false
        field.target=self;field.action=#selector(ask);field.delegate=self;field.setAccessibilityLabel("向 AI 提问或指示标注")
        field.toolTip="回车发送 · ⇧回车换行 · ⌥↑ 回看本机记录 · Esc 清除标注"
        questionEditor.isFieldEditor=true
        questionEditor.compositionChanged={ [weak self] in self?.resizeDraft() }
        row.addSubview(field)
        fold.nextKeyView=field;field.nextKeyView=lesson;lesson.nextKeyView=recentButton;recentButton.nextKeyView=pickButton;pickButton.nextKeyView=submit;submit.nextKeyView=fold
        status.frame=NSRect(x:18,y:10,width:450,height:19);status.font = .systemFont(ofSize:13);status.textColor=secondary;status.autoresizingMask=[.width,.minYMargin]
        status.lineBreakMode = .byTruncatingTail;status.isHidden=true;root.addSubview(status)
        for (item,x,action) in [(disclosure,12,#selector(toggleAnswer)),(placement,102,#selector(togglePlacement))] {
            item.frame=CGRect(x:x,y:4,width:88,height:28);item.isBordered=false;item.imagePosition = .imageLeading
            item.font = .systemFont(ofSize:13,weight:.medium);item.autoresizingMask=[.minYMargin]
            item.target=self;item.action=action;item.isHidden=true;root.addSubview(item)
        }
        review.frame=NSRect(x:barWidth-112,y:6,width:96,height:28);review.isBordered=false;review.font = .systemFont(ofSize:13)
        review.image=NSImage(systemSymbolName:"pencil",accessibilityDescription:nil);review.imagePosition = .imageLeading;review.contentTintColor = .labelColor
        review.autoresizingMask=[.minXMargin,.minYMargin];review.target=self;review.action=#selector(toggleReview);review.isHidden=true
        root.addSubview(review)
        attachment.font = .systemFont(ofSize:13);attachment.frame=NSRect(x:barWidth-209,y:8,width:93,height:24)
        attachment.autoresizingMask=[.minXMargin,.minYMargin];attachment.isHidden=true
        attachment.target=self;attachment.action=#selector(changeAttachment)
        attachment.toolTip="将框内原图发给 AI 识别排版。已手动校对的文字会一并发送，图片不变。"
        root.addSubview(attachment)
        removeSelection.frame=NSRect(x:barWidth-42,y:4,width:28,height:28)
        removeSelection.isBordered=false;removeSelection.title="";removeSelection.isHidden=true
        removeSelection.image=NSImage(systemSymbolName:"xmark.circle.fill",accessibilityDescription:"移除选区")?.withSymbolConfiguration(.init(pointSize:16,weight:.medium))
        removeSelection.contentTintColor=secondary;removeSelection.autoresizingMask=[.minXMargin,.minYMargin]
        removeSelection.target=self;removeSelection.action=#selector(discardSelection);removeSelection.setAccessibilityLabel("移除选区")
        root.addSubview(removeSelection)
        note.frame=NSRect(x:barWidth-110,y:6,width:96,height:28);note.isBordered=false;note.imagePosition = .imageLeading
        note.font = .systemFont(ofSize:13,weight:.medium);note.isHidden=true
        note.target=self;note.action=#selector(saveNote);root.addSubview(note)
        cite.frame=NSRect(x:12,y:7,width:94,height:28);cite.isBordered=false;cite.imagePosition = .imageLeading
        cite.font = .systemFont(ofSize:13,weight:.medium);cite.image=NSImage(systemSymbolName:"quote.opening",accessibilityDescription:nil)
        cite.setAccessibilityLabel("引用回答");cite.hint="引用选中的文字或公式，未选中时引用整条回答"
        cite.target=self;cite.action=#selector(quoteAnswer);cite.isHidden=true;root.addSubview(cite)
        removeQuote.isBordered=false;removeQuote.title="";removeQuote.image=NSImage(systemSymbolName:"xmark.circle",accessibilityDescription:"移除引用")
        removeQuote.hint="移除引用，保留问题";removeQuote.setAccessibilityLabel("移除引用")
        removeQuote.target=self;removeQuote.action=#selector(discardQuote);removeQuote.isHidden=true;root.addSubview(removeQuote)
        excerpt.imageScaling = .scaleProportionallyDown;excerpt.isHidden=true;excerpt.setAccessibilityLabel("框内原图，仅在本机预览");root.addSubview(excerpt)
        scroll.drawsBackground=false;scroll.hasVerticalScroller=true;scroll.autohidesScrollers=true;scroll.isHidden=true;root.addSubview(scroll)
        hint()
        guard monitorMovement else {return}
        // A nonactivating panel can stay open while another app is already key.
        // Global events cover other apps; local events cover our own PDF window.
        let clicks:NSEvent.EventTypeMask=[.leftMouseDown,.rightMouseDown,.otherMouseDown]
        if let monitor=NSEvent.addGlobalMonitorForEvents(matching:clicks,handler:{[weak self] event in
            self?.collapseIfOutside(event.cgEvent?.unflippedLocation ?? event.locationInWindow)
        }) {monitors.append(monitor)}
        if let monitor=NSEvent.addLocalMonitorForEvents(matching:clicks,handler:{[weak self] event in
            if let self,let window=event.window,window !== self.bar,window !== self.bubble,window !== self.layer,
               window.parent !== self.bar,window.level.rawValue<NSWindow.Level.statusBar.rawValue {
                self.collapseIfOutside(window.convertPoint(toScreen:event.locationInWindow))
            }
            return event
        }) {monitors.append(monitor)}
        if let monitor=NSEvent.addGlobalMonitorForEvents(matching:[.scrollWheel,.leftMouseDragged,.otherMouseDragged,.magnify],handler:{[weak self] event in
            self?.movementEvent(event)
        }) {monitors.append(monitor)}
        if let monitor=NSEvent.addLocalMonitorForEvents(matching:[.scrollWheel,.magnify],handler:{[weak self] event in
            if event.window !== self?.bar && event.window !== self?.bubble {self?.movementEvent(event)};return event
        }) {monitors.append(monitor)}
    }
    deinit {stopFrames?();for monitor in monitors {NSEvent.removeMonitor(monitor)}}
    private func drag(_ window:NSWindow,to origin:CGPoint,pointer:CGPoint){
        guard let display=NSScreen.screens.first(where:{$0.frame.contains(pointer)}) ?? window.screen else {return}
        finishFold(open:true)
        finishResize()
        manuallyPlaced=true;originalPosition=nil;beforeReview=nil;beforeRecall=nil
        let frame=display.readerBounds
        window.setFrameOrigin(fitted(CGRect(origin:origin,size:window.frame.size),in:frame).origin)
        canvas.toolbar=window.frame
    }
    func windowDidMove(_ notification:Notification){
        hints.dismiss()
        (notification.object as? ReadingPanel)?.updateLevel()
        canvas.toolbar=bubble.isVisible ? bubble.frame : bar.frame
        if !placing && notification.object as? NSWindow === bar {originalPosition=nil}
    }
    func windowDidResize(_ notification:Notification){(notification.object as? ReadingPanel)?.updateLevel()}
    func displayChanged(){
        finishFold()
        finishResize()
        hints.dismiss()
        for panel in [bar,bubble] where panel.isVisible {panel.updateLevel()}
    }
    private func refreshAction(){
        let waiting=busy || pairing
        submit.isEnabled = !waiting && (editing || permissionIssue || !field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty);submit.isHidden=waiting
        unfold.processing=waiting || generating
        lesson.isHidden=editing || recallIndex != nil || permissionIssue
        lesson.isEnabled = !waiting && !generating
        let ink=theme.map{WorkspaceAppearance.color($0.ink)} ?? NSColor.labelColor
        let help=quotedText != nil ? "讲解引用的回答" : current?.wholeScreen==true && canvas.answer != nil ? "讲解本轮问答" : current==nil || current?.wholeScreen==true ? "讲解当前屏幕文字" : "讲解选区"
        let title=generating ? "正在生成讲解…" : confirmingScreen ? "确认发送文字" : "发送到 Whyboard"
        lesson.setAccessibilityLabel(title);lesson.hint=generating ? title : title+" · "+help
        lesson.contentTintColor=ink
        lesson.image=NSImage(systemSymbolName:generating ? "hourglass" : confirmingScreen ? "envelope.fill" : "envelope",accessibilityDescription:title)?.withSymbolConfiguration(.init(pointSize:16,weight:.medium))
        let width=max(60,(lesson.isHidden ? recentButton : lesson).frame.minX-field.frame.minX-8)
        if field.frame.width != width {field.frame.size.width=width}
        if waiting && !canvas.paused {spinner.startAnimation(nil)}else{spinner.stopAnimation(nil)}
        let needsPair=(current != nil || recallIndex != nil) && !connected && !embedded
        recentButton.isEnabled = !waiting && !editing && !permissionIssue
        let icon=editing ? "checkmark" : permissionIssue ? "gearshape" : needsPair ? "link" : "arrow.up"
        let label=editing ? "应用文字修改，暂不发送" : permissionIssue ? "打开屏幕录制设置" : needsPair ? "核对配对码，暂不发送原文" : quotedText != nil ? "引用回答追问，不读屏  ↩" : recallIndex != nil ? "追问这条记录，不读屏  ↩" : current==nil || current?.wholeScreen==true ? "识别当前屏幕并发送文字  ↩" : "发送你的问题  ↩"
        let copy=transcription != nil
        review.isHidden=waiting || current==nil || current?.wholeScreen==true || (!copy && !editing && (canvas.answer != nil || current?.lines.isEmpty==true || attaching)) || recallIndex != nil
        review.title=copy ? " 复制 LaTeX" : editing ? " 取消修改" : " 校对文字"
        review.hint=copy ? "复制原式的 LaTeX" : editing ? "取消修改  Esc" : "校对识别出的文字"
        review.image=NSImage(systemSymbolName:copy ? "doc.on.doc" : "pencil",accessibilityDescription:nil)
        attachment.isHidden=current?.crop==nil || editing || recallIndex != nil || waiting || quotedText != nil
        pickButton.isEnabled = !editing && !waiting
        if field.isEditable != !editing {field.isEditable = !editing}
        submit.image=NSImage(systemSymbolName:icon,accessibilityDescription:label)?.withSymbolConfiguration(.init(pointSize:16,weight:.semibold))
        submit.hint=label;submit.setAccessibilityLabel(label);submit.needsDisplay=true
    }
    func windowWillReturnFieldEditor(_ sender:NSWindow,to client:Any?)->Any? {
        (client as? NSTextField) === field ? questionEditor : nil
    }
    func controlTextDidChange(_ obj:Notification){
        guard obj.object as? NSControl === field else {return}
        refreshAction()
        resizeDraft()
    }
    private func resizeDraft(){
        if composing {finishFold();finishResize()}
        if inputHeight(width:destination.width) != field.frame.height {statusText(status.stringValue)}
    }
    func control(_ control:NSControl,textView:NSTextView,doCommandBy commandSelector:Selector)->Bool {
        // The input method owns Return, Escape and Backspace during composition.
        guard !textView.hasMarkedText() else {return false}
        if control===field,let event=NSApp.currentEvent,event.type == .keyDown,event.modifierFlags.intersection([.option,.shift,.command,.control]) == .option {
            if event.keyCode==126 {browse(1);return true}
            if event.keyCode==125,recallIndex != nil {browse(-1);return true}
        }
        if control===field,commandSelector == #selector(NSResponder.deleteBackward(_:)),textView.string.isEmpty,
           recallIndex==nil,!removeSelection.isHidden,canvas.answer==nil,!busy,!pairing,!editing {
            if let event=NSApp.currentEvent,event.type == .keyDown,event.isARepeat {return true}
            discardSelection();return true
        }
        if control===field,commandSelector == #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:)) {
            textView.insertText("\n",replacementRange:textView.selectedRange());return true
        }
        if commandSelector == #selector(NSResponder.insertNewline(_:)){ask();return true}
        if commandSelector == #selector(NSResponder.cancelOperation(_:)){escape();return true}
        return false
    }
    private func makePage()->FormulaView {
        let view=FormulaView();view.theme=theme;view.isHidden=true
        view.onResize={ [weak self,weak view] in
            guard let self,view?.isHidden==false else {return}
            self.statusText(self.status.stringValue)
        }
        bar.contentView?.addSubview(view)
        return view
    }
    private func loadRecent()->Bool {
        guard !busy,!scanning,!picking,!pairing,!editing,!permissionIssue,!composing else {return false}
        if recallIndex != nil {return true}
        do {entries=Array(try recall().prefix(LocalStore.limit))}catch{message("无法读取本机记录。");return false}
        recallDrafts=recallDrafts.filter{ id,_ in entries.contains{$0.id==id} }
        quotes=quotes.filter{ id,_ in id=="live" || entries.contains{$0.id==id} }
        guard !entries.isEmpty else {message("还没有伴读记录。");return false}
        return true
    }
    func recentMenu()->NSMenu? {
        guard loadRecent() else {return nil}
        let menu=NSMenu();menu.autoenablesItems=false
        menu.addItem(withTitle:"最近问答 · 仅保留最近 10 条",action:nil,keyEquivalent:"").isEnabled=false
        menu.addItem(.separator())
        let date=DateFormatter();date.dateFormat="MM/dd HH:mm"
        for (index,item) in entries.enumerated(){
            let time=date.string(from:Date(timeIntervalSince1970:item.timestamp))
            let title=item.question.isEmpty ? item.source : item.question.components(separatedBy:.newlines).joined(separator:" ")
            let draft=recallDrafts[item.id]==nil && quotes[item.id]==nil ? "" : " · 草稿"
            let row=menu.addItem(withTitle:"\(time)   \(title.prefix(24))"+(title.count>24 ? "…" : "")+draft,action:#selector(openRecent(_:)),keyEquivalent:"")
            row.target=self;row.tag=index;row.toolTip=item.source+"\n"+item.question
            if recallIndex==index {row.state = .on}
        }
        return menu
    }
    @objc private func showRecent(){
        recentMenu()?.popUp(positioning:nil,at:CGPoint(x:0,y:recentButton.bounds.maxY+4),in:recentButton)
    }
    @objc private func openRecent(_ sender:NSMenuItem){showEntry(sender.tag)}
    func browse(_ delta:Int){
        guard loadRecent() else {return}
        showEntry(min((recallIndex ?? -1)+delta,entries.count-1))
    }
    private func storeRecallDraft(){
        guard let index=recallIndex else {return}
        let text=field.currentEditor()?.string ?? field.stringValue
        recallDrafts[entries[index].id]=text.isEmpty ? nil : text
    }
    private func showEntry(_ index:Int){
        guard entries.indices.contains(index) else {endRecall();return}
        if recallIndex==nil {beforeRecall=destination;liveDraft=field.currentEditor()?.string ?? field.stringValue}
        else {storeRecallDraft()}
        recallIndex=index;recallCollapsed=false
        recallHistory=entries[index].conversation(in:entries)
        field.stringValue=recallDrafts.removeValue(forKey:entries[index].id) ?? ""
        hint();displayEntry();focusDraft()
    }
    private func displayEntry(){
        guard let index=recallIndex else {return}
        let item=entries[index],data=item.annotation
        let drawing=(data["diagram"] as? Object).flatMap{try? JSONSerialization.data(withJSONObject:$0)}.flatMap{try? JSONDecoder().decode(Annotation.Diagram.self,from:$0)}
        let quote=item.latex.isEmpty ? item.quote : item.quote.replacingOccurrences(of:item.latex,with:"").trimmingCharacters(in:.whitespacesAndNewlines)
        if historyView==nil {historyView=makePage()}
        historyView?.display(item.latex,message:data["message"] as? String ?? item.explanation,steps:data["steps"] as? [String] ?? [],diagram:drawing,question:item.question,answer:item.answer,quote:quote)
        preview()
    }
    private func endRecall(){
        guard recallIndex != nil else {return}
        storeRecallDraft()
        recallIndex=nil;recallCollapsed=false;recallHistory=[];entries=[];historyView?.isHidden=true;historyView?.display("")
        field.stringValue=liveDraft;liveDraft=""
        hint();preview();beforeRecall=nil
    }
    private func hint(){
        let text=quotedText != nil ? "针对引用内容追问" : recallIndex != nil ? "继续追问这条记录" : current==nil || (current?.wholeScreen==true && canvas.answer==nil) ? "直接问当前屏幕" : current?.wholeScreen==true ? "继续问当前屏幕" : current?.automatic==true ? "继续问当前页" : canvas.answer==nil ? "想了解这段里的什么？" : "继续问 · Esc 清除选区"
        // AppKit draws the hint in the same field as the marked (uncommitted) text.
        // An independent label remains visible until the first committed edit.
        if field.placeholderAttributedString?.string != text {
            field.placeholderAttributedString=NSAttributedString(string:text,attributes:[.font:field.font!,.foregroundColor:secondary])
            field.setAccessibilityHelp(text)
        }
        refreshAction()
    }
    @objc func toggleBubble(){
        hints.dismiss()
        guard !workspaceHidden else {return}
        if let motion=foldMotion {animateFold(open:!motion.open);return}
        if bubble.isVisible {show(on:bubble.screen);return}
        guard bar.isVisible else {show();return}
        finishResize()
        bubble.setFrameTopLeftPoint(CGPoint(x:bar.frame.minX+6,y:bar.frame.maxY-6))
        animateFold(open:false)
    }
    private var canAnimate:Bool {!canvas.paused && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion && !composing && !workspaceHidden}
    private struct FoldMotion {
        let open:Bool,initial:CGFloat,duration:TimeInterval
        var start:TimeInterval?
        var progress:CGFloat
    }
    private var foldMotion:FoldMotion?
    private var folding:Bool {foldMotion?.open==false}
    var animating:Bool {foldMotion != nil || resize != nil}
    // Reveal the live bar inside its final bounds so the editor and WebKit never
    // have to lay out at the width of the floating W. Both windows share one mark.
    private func animateFold(open:Bool){
        let initial=foldMotion?.progress ?? (open ? 0 : 1)
        // A reversal starts at the last displayed position, with a shorter trip.
        let distance=open ? 1-initial : initial
        let duration=(open ? 0.30 : 0.23)*sqrt(distance)
        foldMotion=FoldMotion(open:open,initial:initial,duration:duration,progress:initial)
        if open {syncOverlay()}else{layer.orderOut(nil)}
        guard canAnimate,duration>0 else {finishFold();return}
        drawFold(initial);startFrames()
    }
    private func drawFold(_ p:CGFloat){
        guard let root=bar.contentView as? BarSurface else {return}
        func fade(_ start:CGFloat,_ end:CGFloat)->CGFloat {
            let t=min(1,max(0,(p-start)/(end-start)))
            return t*t*(3-2*t)
        }
        let small=bar.convertFromScreen(bubble.frame),full=root.bounds
        let width=small.width+(full.width-small.width)*p
        // The compact row grows around the W first. A tall answer follows below;
        // when parked at the Dock, the same extra height unfolds upwards.
        let extra=max(0,full.height-50)
        let height=small.height+(full.height-extra-small.height)*p+extra*p*p
        let rise=full.maxY-small.maxY,up=min(extra,max(0,rise-6))
        let left=small.minX*(1-p),top=small.maxY+(rise-up)*p+up*p*p
        let rect=CGRect(x:left,y:top-height,width:width,height:height)
        root.opacity=fade(0,0.48);root.reveal=rect
        let mask=(root.layer?.mask as? CAShapeLayer) ?? CAShapeLayer()
        CATransaction.begin();CATransaction.setDisableActions(true)
        let radius=min(24,height/2)
        mask.contentsScale=bar.backingScaleFactor
        mask.frame=full;mask.path=CGPath(roundedRect:rect,cornerWidth:radius,cornerHeight:radius,transform:nil)
        if root.layer?.mask !== mask {root.layer?.mask=mask}
        // Reveal, don't resize, the live editor. In particular, a multi-line draft
        // must never wrap at an intermediate width. Align only the row, not the glyph.
        let scale=bar.backingScaleFactor
        func pixel(_ x:CGFloat)->CGFloat {round(x*scale)/scale}
        let margin=6*(1-p)
        row.frame=CGRect(x:pixel(left-margin),y:pixel(top+margin)-row.frame.height,width:full.width,height:row.frame.height)
        fold.markExpansion=p
        fold.floatingAmount=1-root.opacity;fold.processing=unfold.processing
        let text=fade(0.43,0.76),details=fade(0.74,1)
        for item in row.subviews where item !== fold {
            if item is BarButton || item === spinner {
                // Start each action once its trailing edge fits inside the reveal.
                let start=min(0.99,max(0,(item.frame.maxX-small.width)/max(1,full.width-small.width)))
                item.alphaValue=fade(start,min(1,start+0.18))
            }else{item.alphaValue=text}
        }
        for item in root.subviews where item !== row {item.alphaValue=details}
        CATransaction.commit()
        bar.invalidateShadow()
    }
    private func finishFold(open:Bool?=nil){
        guard let motion=foldMotion else {return}
        foldMotion=nil;stopClock()
        if !(open ?? motion.open) {
            bubble.orderFrontRegardless();bar.orderOut(nil);canvas.toolbar=bubble.frame
        }
        let root=bar.contentView as? BarSurface
        root?.layer?.mask=nil;root?.opacity=1;root?.reveal=nil
        row.frame=CGRect(x:0,y:bar.frame.height-row.frame.height,width:bar.frame.width,height:row.frame.height)
        fold.markExpansion=1
        fold.floatingAmount=0;fold.processing=false
        for item in row.subviews {item.alphaValue=1}
        for item in root?.subviews ?? [] {item.alphaValue=1}
        bar.invalidateShadow()
    }
    func collapseIfOutside(_ point:CGPoint){
        // Leave the draft visible without reclaiming focus from the clicked document.
        guard bar.isVisible,!bubble.isVisible,!folding,!workspaceHidden,!picking,!scanning,!composing,!editing,!bar.frame.contains(point) else {return}
        hints.dismiss()
        if recallIndex != nil {recallCollapsed=true;statusText(status.stringValue);return}
        guard !collapsed,canvas.answer != nil || showingExcerpt || busy else {return}
        collapsed=true
        statusText(status.stringValue)
    }
    private func syncOverlay(){
        guard !picking else {return}
        if (onPaper || canvas.drawMarks) && canvas.answer != nil && !busy && !collapsed && anchored && !workspaceHidden && !bubble.isVisible && !folding && recallIndex==nil {layer.orderFrontRegardless()}
        else {layer.orderOut(nil)}
    }
    @objc func toggleAnswer(){
        if recallIndex != nil {recallCollapsed.toggle();statusText(status.stringValue);return}
        guard canvas.answer != nil || excerpt.image != nil,!busy,!editing,recallIndex==nil else {return}
        collapsed.toggle();refreshAction();preview();focusDraft()
    }
    private var answerPage:FormulaView? {recallIndex != nil ? historyView : formula}
    func quoteFocusedAnswer()->Bool {
        guard bar.isKeyWindow,let page=answerPage,!page.isHidden,let view=bar.firstResponder as? NSView,
              view===page || view.isDescendant(of:page) else {return false}
        quoteAnswer();return true
    }
    @objc func quoteAnswer(){
        guard !busy,!scanning,!picking,!composing,!workspaceHidden,!cite.isHidden else {return}
        if recallIndex==nil,onPaper,let result=canvas.answer {
            setQuote(result.body);return
        }
        guard let page=answerPage,page.rendered,!page.isHidden else {return}
        let key=quoteKey,ticket=generation,turn=lastTurn?.id
        page.evaluateJavaScript("answerQuote()") { [weak self,weak page] value,_ in
            guard let self,let page,!page.isHidden,self.bar.isVisible,self.quoteKey==key,self.generation==ticket,
                  self.lastTurn?.id==turn,!self.busy,!self.scanning,!self.picking,!self.composing else {return}
            guard let text=value as? String,!text.isEmpty else {
                self.notifyLesson("请在回答正文里选择文字或公式");return
            }
            self.setQuote(text)
        }
    }
    private func setQuote(_ text:String){
        guard text.utf16.count<=12000 else {notifyLesson("请选中一小段回答再引用");return}
        quotes[quoteKey]=text;hint();preview();focusDraft()
        if let editor=field.currentEditor(){editor.selectedRange=NSRange(location:editor.string.utf16.count,length:0)}
    }
    @objc func discardQuote(){
        guard !busy else {return}
        quotes[quoteKey]=nil;hint();preview();focusDraft()
    }
    @objc func togglePlacement(){
        guard anchored,!busy,let result=canvas.answer,recallIndex==nil else {return}
        let place=onPaper ? nil : canvas.freeSpace(for:result,toolbar:compactToolbar)?.rect
        if !onPaper && place==nil {
            notifyLesson("附近没有足够的留白，回答保留在框内");return
        }
        collapsed=false
        present(result,latex:transcription ?? "",at:place)
        preview();focusDraft()
    }
    private func inputHeight(width:CGFloat)->CGFloat {
        let draft=field.currentEditor()?.string ?? field.stringValue
        guard !draft.isEmpty else {return lineHeight}
        let available=field.frame.width+width-row.frame.width
        let limit=(lineHeight-1)*6+1
        // Reading the live editor's layoutManager can switch TextKit modes and
        // commit a marked syllable. Measure in a separate, bounded container.
        let container=NSTextContainer(size:CGSize(width:available-4,height:limit))
        container.lineFragmentPadding=0
        let layout=NSLayoutManager(),storage=NSTextStorage(string:draft,attributes:[.font:field.font!])
        storage.addLayoutManager(layout);layout.addTextContainer(container);layout.ensureLayout(for:container)
        let height=max(layout.usedRect(for:container).maxY,layout.extraLineFragmentRect.maxY)
        return min(limit,max(lineHeight,ceil(height)+1))
    }
    private var compactToolbar:CGRect {
        let height=78+inputHeight(width:barWidth)-lineHeight
        return CGRect(x:bar.frame.minX,y:bar.frame.maxY-height,width:barWidth,height:height)
    }
    // Keep the WebKit typesetting width fixed. Only the visible panel and its
    // controls follow the display clock, including when a transition reverses.
    private struct Layout {
        let frame:CGRect,growth:CGFloat,footer:CGFloat,content:CGFloat
    }
    private struct Resize {
        let from:CGRect,start:TimeInterval,duration:TimeInterval
        var verticalFrom:CGRect,verticalStart:TimeInterval
        var target:Layout
    }
    private var resize:Resize?
    private var stopFrames:(()->Void)?
    private func stopClock(){stopFrames?();stopFrames=nil}
    private var destination:CGRect {resize?.target.frame ?? bar.frame}
    private func finishResize(){
        guard let target=resize?.target else {return}
        stopClock();resize=nil
        layout(target,in:target.frame)
    }
    private func transition(to target:Layout){
        if let motion=foldMotion,canAnimate,target.frame.contains(bubble.frame) {
            // An answer can finish loading while the user is folding the panel.
            layout(target,in:target.frame);drawFold(motion.progress);return
        }
        finishFold()
        let from=bar.frame,delta=abs(from.width-target.frame.width)
        guard bar.isVisible,canAnimate,!editing,!picking,delta>0 else {
            stopClock();resize=nil
            layout(target,in:target.frame);return
        }
        let now=ProcessInfo.processInfo.systemUptime
        if resize?.target.frame.width==target.frame.width {
            // A late WebKit measurement changes the height, not the width clock.
            if resize?.target.frame != target.frame {
                resize?.verticalFrom=from;resize?.verticalStart=now
            }
            resize?.target=target
        }else{
            let duration=(from.width<target.frame.width ? 0.24 : 0.19)*min(1,sqrt(delta/140))
            resize=Resize(from:from,start:now,duration:duration,verticalFrom:from,verticalStart:now,target:target)
        }
        animationFrame()
        if resize != nil {startFrames()}
    }
    private func startFrames(){
        guard stopFrames==nil else {return}
        if #available(macOS 14.0,*),let screen=bar.screen {
            let link=screen.displayLink(target:self,selector:#selector(displayFrame(_:)))
            link.add(to:.main,forMode:.common);stopFrames={link.invalidate()}
        }else{
            let timer=Timer(timeInterval:1/60,repeats:true){[weak self] _ in self?.animationFrame()}
            RunLoop.main.add(timer,forMode:.common);stopFrames={timer.invalidate()}
        }
    }
    @available(macOS 14.0,*)
    @objc private func displayFrame(_ link:CADisplayLink){
        // Use presentation times, independent of when AppKit services the callback.
        animationFrame(time:link.targetTimestamp,previous:link.timestamp)
    }
    private func animationFrame(time:TimeInterval=CACurrentMediaTime(),previous:TimeInterval?=nil){
        if let motion=foldMotion {
            // Bringing a panel forward and focusing the editor can take a frame.
            // Start at the first display tick so that work never skips the small W.
            let start=motion.start ?? previous ?? (time-1.0/60)
            foldMotion?.start=start
            let elapsed=max(0,time-start)
            guard elapsed<motion.duration,canAnimate else {finishFold();return}
            let t=elapsed/motion.duration
            // Ease in briefly, then settle gently. Closing is shorter and more symmetric.
            let travel=motion.open ? t*t*(6-8*t+3*t*t) : t*t*(3-2*t)
            let progress=motion.initial+((motion.open ? 1 : 0)-motion.initial)*travel
            foldMotion?.progress=progress;drawFold(progress);return
        }
        guard let resize else {return}
        let remaining=resize.start+resize.duration-ProcessInfo.processInfo.systemUptime
        guard remaining>0,bar.isVisible,!NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else {finishResize();return}
        let from=resize.from,target=resize.target,to=target.frame
        let horizontal=pow(remaining/resize.duration,3)
        let vertical=pow(remaining/(resize.start+resize.duration-resize.verticalStart),3)
        let width=to.width+round((from.width-to.width)*horizontal)
        let x=to.minX+round((from.minX-to.minX)*horizontal)
        let height=max(to.height-target.content,to.height+round((resize.verticalFrom.height-to.height)*vertical))
        let top=to.maxY+round((resize.verticalFrom.maxY-to.maxY)*vertical)
        let rect=CGRect(x:x,y:top-height,width:width,height:height)
        layout(target,in:rect)
    }
    private func statusText(_ text:String){
        let answered=canvas.answer != nil && recallIndex==nil && !editing && !busy && !pairing
        let hiddenCrop=collapsed && canvas.answer==nil && excerpt.image != nil && recallIndex==nil && !editing && !busy && !pairing
        let canPlace=answered && anchored && (onPaper || (transcription==nil && canvas.answer?.body.contains("$")==false && canvas.answer?.body.contains("\\")==false))
        let recalling=recallIndex != nil
        let disclosureTitle=recalling ? (recallCollapsed ? "展开记录" : "收起记录") : hiddenCrop ? "展开原图" : collapsed ? "展开回答" : "收起回答"
        for (item,visible,title,icon) in [(disclosure,recalling || answered || hiddenCrop,disclosureTitle,(recalling ? recallCollapsed : collapsed) ? "chevron.down" : "chevron.up"),(placement,canPlace,onPaper ? "移回框内" : "写到屏幕",onPaper ? "text.bubble" : "pencil.tip")] {
            item.isHidden = !visible
            guard visible else {continue}
            let ink=theme.map{WorkspaceAppearance.color($0.ink)} ?? .labelColor
            item.attributedTitle=NSAttributedString(string:" "+title,attributes:[.font:item.font!,.foregroundColor:ink])
            item.image=NSImage(systemSymbolName:icon,accessibilityDescription:nil)?.withSymbolConfiguration(.init(pointSize:12,weight:.medium))
            item.contentTintColor=ink;item.setAccessibilityLabel(title);item.hint=title
        }
        status.stringValue=text;status.toolTip=text;status.isHidden=text.isEmpty || (answered && text=="回答")
        let detail=recallIndex==nil && !editing && !text.isEmpty && !pairing
        formula?.isHidden = busy || collapsed || !detail || formula?.hasContent != true
        historyView?.isHidden = !recalling || recallCollapsed
        excerpt.isHidden = collapsed || !detail || canvas.answer != nil || excerpt.image==nil
        let area=current?.crop?.area ?? .zero
        let page=recalling && !recallCollapsed ? historyView : showingAnswer ? formula : nil
        let canQuote=(answered && !collapsed) || (recalling && !recallCollapsed && !busy)
        let footer:CGFloat=canQuote || quotedText != nil || (canPlace && !review.isHidden && !attachment.isHidden) ? 32 : 0
        let compactNote=footer==0 && !review.isHidden && !attachment.isHidden
        note.frame.size.width=compactNote ? 64 : 96
        note.isHidden = !answered
        note.isEnabled = !savingNote && noteResult.isEmpty
        let noteLabel=savingNote ? "整理中…" : noteResult.isEmpty ? "记入笔记" : "已记入"
        let ink=theme.map{WorkspaceAppearance.color($0.ink)} ?? .labelColor
        cite.isHidden = !canQuote || quotedText != nil;cite.contentTintColor=ink
        cite.attributedTitle=NSAttributedString(string:" 引用回答",attributes:[.font:cite.font!,.foregroundColor:ink])
        removeQuote.isHidden=quotedText==nil;removeQuote.isEnabled = !busy;removeQuote.contentTintColor=ink
        note.attributedTitle=NSAttributedString(string:compactNote ? noteLabel : " "+noteLabel,attributes:[.font:note.font!,.foregroundColor:ink])
        note.image=compactNote ? nil : NSImage(systemSymbolName:savingNote ? "hourglass" : noteResult.isEmpty ? "square.and.pencil" : "checkmark",accessibilityDescription:nil)?.withSymbolConfiguration(.init(pointSize:13,weight:.medium))
        note.contentTintColor=ink;note.setAccessibilityLabel(noteLabel)
        note.hint=savingNote ? "正在整理本轮问答…" : noteResult.isEmpty ? "记入笔记 · 补充近 7 天的相似笔记，或新建一篇" : noteResult
        let visible=(bar.screen ?? screen).visibleFrame
        let width=min(page?.preferredWidth ?? barWidth,visible.width-16)
        let imageHeight:CGFloat=showingExcerpt ? min(184,max(50,(width-36)*area.height/max(1,area.width))) : 0
        let growth=inputHeight(width:width)-lineHeight
        let maxHeight=max(60,floor(visible.height*0.85)-92-growth-footer)
        let content=imageHeight+(page.map{min(maxHeight,$0.contentHeight>0 ? $0.contentHeight+2 : 96)} ?? 0)
        let extra:CGFloat=editing ? min(224,scroll.documentView?.frame.height ?? 0)+14 : content>0 ? content+14 : 0
        let height:CGFloat=(text.isEmpty && !answered ? 50 : 78+extra)+growth+footer
        let previous=recalling ? destination : beforeRecall ?? destination
        var rect=previous;rect.origin.y=rect.maxY-height;rect.size.height=height
        rect.size.width=width
        if current==nil,!recalling,text.isEmpty,let position=originalPosition {
            rect.origin=CGPoint(x:position.x,y:position.y-height);originalPosition=nil
        }
        if let screen=bar.screen {
            // Expanding an answer above the Dock should not cover it automatically.
            let frame=visible.contains(previous) ? visible : screen.readerBounds
            if manuallyPlaced && previous.minY==screen.frame.minY {rect.origin.y=screen.frame.minY}
            rect=fitted(rect,in:frame)
            if content>0,anchored,current?.wholeScreen != true,recallIndex==nil,let area=current?.area,rect.intersects(area),!previous.intersects(area) {
                let other=area.midY>visible.midY ? visible.minY+10 : visible.maxY-height-10
                if originalPosition==nil {originalPosition=CGPoint(x:previous.minX,y:previous.maxY)}
                rect.origin.y=other
            }
        }
        removeSelection.isHidden = !recalling && !answered && (current?.automatic != false || pairing || text.isEmpty)
        removeSelection.setAccessibilityLabel(recalling ? "返回当前问答" : answered ? "清除本轮问答" : "移除选区")
        removeSelection.hint=recalling ? "返回当前问答  Esc" : answered ? "清除本轮问答和选区，保留输入内容与历史记录  Esc" : busy ? "清除本轮选区，已发出的请求无法撤回" : editing ? "放弃校对并移除选区" : "移除选区，保留输入内容  Esc"
        transition(to:Layout(frame:rect,growth:growth,footer:footer,content:content))
        syncOverlay()
    }
    private func layout(_ target:Layout,in rect:CGRect){
        let growth=target.growth,footer=target.footer,answered = !note.isHidden
        placing=true;bar.setFrame(rect,display:false);placing=false
        row.frame=CGRect(x:0,y:rect.height-50-growth,width:rect.width,height:50+growth)
        field.frame.size.height=lineHeight+growth
        let detailTop=rect.height-growth
        removeSelection.frame.origin=CGPoint(x:rect.width-42,y:detailTop-73)
        var end=removeSelection.isHidden ? rect.width-16 : removeSelection.frame.minX-4
        if !review.isHidden {review.frame.origin.x=end-review.frame.width;end=review.frame.minX-4}
        if !attachment.isHidden {attachment.frame.origin.x=end-attachment.frame.width;end=attachment.frame.minX-5}
        if footer>0 {note.frame.origin=CGPoint(x:rect.width-110,y:7)}
        else if answered {note.frame.origin=CGPoint(x:end-note.frame.width,y:detailTop-73);end=note.frame.minX-4}
        quotePreview?.isHidden=quotedText==nil
        if let quotedText {
            removeQuote.frame=CGRect(x:(answered ? note.frame.minX : rect.width-12)-32,y:7,width:28,height:28)
            if quotePreview==nil {quotePreview=makePage();quotePreview?.onResize=nil}
            quotePreview?.isHidden=false
            quotePreview?.frame=CGRect(x:18,y:5,width:max(0,removeQuote.frame.minX-22),height:32)
            quotePreview?.previewQuote(quotedText)
        }
        let start:CGFloat = !placement.isHidden ? 198 : disclosure.isHidden ? 18 : 108
        // NSTextField draws from the top of its cell; buttons center their titles.
        let center=detailTop-59
        status.frame=NSRect(x:start,y:0,width:max(0,end-start),height:status.intrinsicContentSize.height)
        for control in [status,disclosure,placement,review,attachment] as [NSControl] {
            control.frame.origin.y=center-control.frame.height/2
        }
        if showingExcerpt {excerpt.frame=CGRect(x:18,y:14,width:rect.width-36,height:target.content)}
        if let page=answerPage,!page.isHidden {
            let available=rect.height-(target.frame.height-target.content)
            let viewport=max(1,min(target.content,available))
            page.frame=CGRect(x:18,y:14+footer+max(0,available-viewport),width:target.frame.width-36,height:viewport)
            page.alphaValue=max(0,min(1,1-(target.frame.width-rect.width)/24))
        }
        if editing {scroll.frame=NSRect(x:18,y:14,width:rect.width-36,height:detailTop-92)}
        bar.contentView?.needsDisplay=true;bar.invalidateShadow()
        canvas.toolbar=bubble.isVisible ? bubble.frame : bar.frame
    }
    private func focusDraft(){
        guard field.currentEditor()==nil else {return}
        bar.makeFirstResponder(field)
        if let editor=field.currentEditor(){editor.selectedRange=NSRange(location:editor.string.utf16.count,length:0)}
    }
    @objc private func changeAttachment(){refreshAction();preview();focusDraft()}
    private func preview(){
        if let index=recallIndex {
            messageID+=1
            statusText("\(index+1) / \(entries.count)  ·  Esc 返回  ·  \(entries[index].question)");return
        }
        guard let scope=current else {statusText("");return}
        if quotedText != nil {messageID+=1;statusText("引用追问 · 不读屏");return}
        if canvas.answer != nil && !attaching {
            messageID+=1
            statusText(scope.fromReader ? "伴读摘录" : !anchored ? "原文已移动" : scope.wholeScreen ? "回车重新读屏" : scope.automatic ? "回车读取当前页" : "回答");return
        }
        if scope.wholeScreen {
            if confirmingScreen {message("再点信封发送 \(scope.lines.count) 行文字，可能含其他窗口内容。Esc 取消。",sticky:true)}
            else {statusText(anchored ? "回车重新读屏" : "画面已变化，请重新读屏")}
            return
        }
        if !anchored && !scope.fromReader {
            message(attaching ? "将发送之前的框选图" : "已保留原选区 · 仅发文字",sticky:true);return
        }
        if scope.crop != nil {
            let label:String
            if !connected && !embedded {label="回车配对，暂不发送"}
            else if attaching {label=scope.reviewed ? "将发送框内图片和校对文字" : "随问题发送框内原图"}
            else if transcription != nil {label="已识别原式 · 追问仅发文字"}
            else if scope.needsMathReview {label="识别公式请勾选「附框选图」"}
            else {label=scope.reviewed ? "将发送已校对的文字" : "仅发文字 · 看图请勾选附图"}
            message(label,sticky:true);return
        }
        let action=connected || embedded ? "输入问题后发送" : "回车配对，暂不发送"
        message("已识别 \(scope.lines.count) 行  ·  \(action)",sticky:true)
    }
    func connectionReady(){
        if recallIndex != nil {preview();return}
        if current != nil && canvas.answer==nil && !busy && !editing && recallIndex==nil {preview()}
    }
    private var beforeReview:CGRect?
    @objc func toggleReview(){
        if let latex=transcription {
            pasteboard.clearContents();pasteboard.setString(latex,forType:.string)
            message("已复制 LaTeX");focusDraft();return
        }
        if editing {endReview();preview();return}
        guard let scope=current,!scope.wholeScreen,!scope.lines.isEmpty,!busy,!pairing,canvas.answer==nil else {return}
        finishResize()
        beforeReview=bar.frame
        let width=bar.frame.width-36
        let rows=TextRows(frame:NSRect(x:0,y:0,width:width,height:0))
        var y:CGFloat=0
        let lines=scope.reviewLines
        // Fraction bars, brackets and radical ends can all extend beyond Vision's boxes.
        // Keep the crop intact above the editable rows, even if OCR skipped a row.
        if scope.needsMathReview,let image=excerpt.image {
            let height=min(160,max(58,(width-24)*scope.area.height/scope.area.width))
            let original=NSImageView(frame:CGRect(x:0,y:0,width:width-14,height:height))
            original.image=image;original.imageScaling = .scaleProportionallyDown
            rows.addSubview(original);y=height+6
        }
        for (i,line) in lines.enumerated(){
            let number=NSTextField(labelWithString:String(i+1))
            number.frame=NSRect(x:0,y:y+6,width:28,height:20);number.font = .monospacedDigitSystemFont(ofSize:12,weight:.regular);number.textColor=secondary
            rows.addSubview(number)
            let input=NSTextField(string:line.text)
            input.frame=NSRect(x:30,y:y+2,width:width-48,height:26);y+=32
            if line.text.isEmpty {input.placeholderString="填写第 \(i+1) 行原式"}
            input.font = field.font;input.isBezeled=false;input.drawsBackground=false
            input.usesSingleLineMode=true;input.cell?.isScrollable=true;input.delegate=self
            input.setAccessibilityLabel("第 \(i+1) 行");rows.addSubview(input);corrections.append(input)
        }
        rows.frame.size.height=y;scroll.documentView=rows;scroll.isHidden=false;refreshAction()
        message(scope.needsMathReview ? "手填原式，或取消后勾选「附框选图」" : "校对本机文字，点 ✓ 确认，不发送。",sticky:true)
        rows.scroll(.zero);bar.makeFirstResponder(corrections.first)
    }
    private func endReview(){
        guard editing else {return}
        corrections=[];scroll.documentView=nil;scroll.isHidden=true;refreshAction()
        if let beforeReview {placing=true;bar.setFrame(beforeReview,display:true);placing=false}
        beforeReview=nil;focusDraft()
    }
    private func applyReview(){
        guard let scope=current else {return}
        let original=scope.reviewLines
        guard original.count==corrections.count else {return}
        if let blank=zip(corrections,original).first(where:{$1.text.isEmpty && $0.stringValue.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty}) {
            bar.makeFirstResponder(blank.0);message("请填入未识别的原式，或取消后勾选附图。",sticky:true);return
        }
        let lines=zip(corrections,original).compactMap { input,line -> Source.Line? in
            let value=input.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
            return value.isEmpty ? nil : Source.Line(text:value,rect:line.rect)
        }
        let corrected=ReadingScope(source:scope.source,location:scope.location,lines:lines,crop:scope.crop,reviewed:true,fromReader:scope.fromReader)
        guard !lines.isEmpty,corrected.quote.utf16.count<=12000 else {message("请保留至少一行，全文不超过 12000 字。",sticky:true);return}
        endReview();canvas.scope=corrected;preview()
    }
    func requireCaptureAccess(for name:String){
        show()
        // A denied attempt to select a new region must not erase the last one.
        guard current==nil,!busy,!pairing,recallIndex==nil else {
            message("原选区已保留。请从菜单栏书本图标检查录屏权限。")
            return
        }
        permissionIssue=true
        message("点齿轮允许“\(name)”录屏，再按回车提问或 ⌥⇧S 框选。",sticky:true)
    }
    func captureAccessReady(){
        guard permissionIssue else {return}
        permissionIssue=false
        message("已允许录屏。按回车提问，或按 ⌥⇧S 框选。")
    }
    func openCaptureSettings(){
        NSWorkspace.shared.open(URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")!)
    }
    func message(_ text:String,sticky:Bool=false){
        messageID+=1;let id=messageID;statusText(text)
        if !sticky {DispatchQueue.main.asyncAfter(deadline:.now()+5){[weak self] in
            guard let self,self.messageID==id else {return}
            self.preview()
        }}
    }
    func show(on display:NSScreen?=nil,focus:Bool=true){
        hints.dismiss()
        guard !workspaceHidden else {restorePanel=bar;return}
        if folding {animateFold(open:true)}
        let display=display ?? screen,frame=display.visibleFrame
        let page=recallIndex != nil && !recallCollapsed ? historyView : showingAnswer ? formula : nil
        let width=min(page?.preferredWidth ?? barWidth,frame.width-16)
        let folded=bubble.isVisible
        if folded {
            let rect=CGRect(x:bubble.frame.minX-6,y:bubble.frame.maxY+6-bar.frame.height,width:width,height:bar.frame.height)
            let bounds=frame.contains(bubble.frame) ? frame : display.readerBounds
            placing=true;bar.setFrame(fitted(rect,in:bounds),display:false);placing=false
            animateFold(open:true)
            bar.displayIfNeeded()
        }else if (!manuallyPlaced && !bar.isVisible) || !display.readerBounds.contains(bar.frame) || width != destination.width {
            finishResize()
            bar.setFrame(CGRect(x:frame.midX-width/2,y:frame.maxY-bar.frame.height-10,width:width,height:bar.frame.height),display:true)
        }
        if focus {
            bar.makeKeyAndOrderFront(nil);bar.makeFirstResponder(corrections.first ?? field)
            if let editor=field.currentEditor(),editor.selectedRange.length>0 {editor.selectedRange=NSRange(location:editor.string.utf16.count,length:0)}
        }
        else {bar.orderFrontRegardless()}
        if folded {bubble.orderOut(nil)}
        canvas.toolbar=bar.frame
        syncOverlay()
    }
    func setWorkspaceHidden(_ hidden:Bool){
        guard workspaceHidden != hidden else {return}
        workspaceHidden=hidden
        if hidden {
            finishFold()
            finishResize()
            hints.dismiss()
            restorePanel=bubble.isVisible ? bubble : bar.isVisible ? bar : nil
            moved()
            bar.orderOut(nil);bubble.orderOut(nil);layer.orderOut(nil);notice.orderOut(nil)
        }else{
            // Restore the same panel without stealing focus from the reading app.
            restorePanel?.updateLevel();restorePanel?.orderFrontRegardless();restorePanel=nil
        }
    }
    @objc func hide(){hints.dismiss();restorePanel=nil;finishFold();clear();finishResize();bar.orderOut(nil);bubble.orderOut(nil);notice.orderOut(nil)}
    @objc private func pick(){selectRegion()}
    @objc private func discardSelection(){
        if recallIndex != nil {endRecall();return}
        guard current?.automatic==false || canvas.answer != nil,recallIndex==nil else {return}
        let cursor=field.currentEditor()?.selectedRange
        clear()
        if field.currentEditor()==nil {bar.makeFirstResponder(field)}
        if let editor=field.currentEditor(),!composing {
            editor.selectedRange=cursor ?? NSRange(location:editor.string.utf16.count,length:0)
        }
    }
    func escape(){
        guard !composing else {return}
        if picking {picker.pick?(nil);return}
        if scanning {scanning=false;generation+=1;return}
        if quotedText != nil && !busy {discardQuote();return}
        if recallIndex != nil {endRecall()}
        else if editing {toggleReview()}
        else if current?.automatic==false || canvas.answer != nil {discardSelection()}
        else if current != nil || busy || pairing || permissionIssue {clear()}
        else {toggleBubble()}
    }
    private func movementEvent(_ event:NSEvent){
        guard !picking,anchored,layer.frame.contains(NSEvent.mouseLocation) else {return}
        if event.type == .scrollWheel && event.scrollingDeltaX==0 && event.scrollingDeltaY==0 {return}
        if event.type == .magnify && event.magnification==0 {return}
        checkMovement()
    }
    func checkMovement(){
        guard anchored else {return}
        guard !busy,layer.isVisible,canvas.answer != nil else {moved();return}
        // Keep the existing ink fixed for five seconds from the first gesture.
        // Momentum events don't extend the deadline or cause repeated captures.
        guard movementCheck==nil else {return}
        let ticket=UUID();movementCheck=ticket
        DispatchQueue.main.asyncAfter(deadline:.now()+5){[weak self] in
            guard let self,self.movementCheck==ticket else {return}
            guard self.layer.isVisible,let scope=self.current,let paper=self.canvas.paper,let samplePaper=self.samplePaper,let display=self.layer.screen else {self.moved();return}
            samplePaper(scope,display){[weak self] fresh in
                guard let self,self.movementCheck==ticket else {return}
                self.movementCheck=nil
                var regions=self.canvas.answer?.targets ?? []
                if regions.isEmpty {regions=[scope.area]}
                if !self.canvas.noteFrame.isEmpty {regions.append(self.canvas.noteFrame)}
                guard let fresh,paper.matches(fresh,around:regions) else {self.moved();return}
            }
        }
    }
    func moved(){
        if picking {picker.pick?(nil)}
        if scanning {scanning=false;generation+=1}
        // Scrolling invalidates screen coordinates, never the captured content or its request.
        guard anchored else {return}
        movementCheck=nil;anchored=false;screenPreview=false;layer.orderOut(nil);canvas.paper=nil;originalPosition=nil;refreshAction()
        if onPaper,let result=canvas.answer {
            collapsed=true
            present(result,latex:transcription ?? "",at:nil)
        }
        if current != nil && !busy && !editing && !pairing && recallIndex==nil {preview()}
    }
    func clear(){
        picker.pick=nil;selectionPanel.orderOut(nil);scanning=false;quotes["live"]=nil
        savedLessonScope=nil
        noteID=UUID();savingNote=false;noteTopic="";noteResult=""
        endRecall()
        endReview()
        permissionIssue=false
        anchored=false;screenPreview=false;collapsed=false;onPaper=false;attachment.state = .off;formula?.display("");excerpt.image=nil
        if pairing {pairing=false;cancelPairing()}
        generation+=1;movementCheck=nil;busy=false;canvas.scope=nil;canvas.answer=nil;canvas.paper=nil;history=[];lastTurn=nil
        layer.level = .floating;layer.ignoresMouseEvents=true;layer.orderOut(nil);messageID+=1;statusText("");hint()
    }
    private func prepare(_ screen:NSScreen){
        let frame=screen.frame
        canvas.displayBounds=screen.visibleFrame
        canvas.origin=frame.origin;layer.setFrame(frame,display:false);canvas.frame=CGRect(origin:.zero,size:frame.size)
    }
    func choose(on display:NSScreen,completion:@escaping(CGRect?)->Void){
        guard !workspaceHidden,!picking,!scanning,!busy,!pairing,!editing,!composing else {return}
        finishFold()
        finishResize()
        hints.dismiss();notice.orderOut(nil)
        let wasKey=bar.isKeyWindow
        selectionPanel.setFrame(display.frame,display:false)
        picker.frame=CGRect(origin:.zero,size:display.frame.size)
        let top=display.visibleFrame.maxY-display.frame.minY-44
        picker.hintY=bar.isVisible && bar.frame.contains(CGPoint(x:display.frame.midX,y:top+display.frame.minY)) ? display.visibleFrame.minY-display.frame.minY+22 : top
        picker.pick={ [weak self] region in
            guard let self else {return}
            self.picker.pick=nil;self.selectionPanel.orderOut(nil)
            if wasKey && self.bar.isVisible && !self.workspaceHidden {self.bar.makeKey()}
            completion(region)
        }
        selectionPanel.makeKeyAndOrderFront(nil);selectionPanel.makeFirstResponder(picker)
    }
    func intersectsReader(_ rect:CGRect)->Bool {
        if bar.isVisible && bar.frame.intersects(rect) || bubble.isVisible && bubble.frame.intersects(rect) {return true}
        guard layer.isVisible else {return false}
        if onPaper && canvas.noteFrame.intersects(rect) {return true}
        return canvas.drawMarks && canvas.answer?.targets.contains{$0.insetBy(dx:-32,dy:-12).intersects(rect)}==true
    }
    // WebKit draws in a separate process and is missing from AppKit's cached
    // bitmap. Composite its visible viewport locally, without reading the desktop.
    @MainActor func panelImage(in rect:CGRect) async throws -> CGImage? {
        guard bar.isVisible,bar.frame.contains(rect),let root=bar.contentView else {return nil}
        let frame=bar.frame,box=root.convert(bar.convertFromScreen(rect),from:nil)
        root.layoutSubtreeIfNeeded();root.displayIfNeeded()
        guard let bitmap=root.bitmapImageRepForCachingDisplay(in:box) else {return nil}
        root.cacheDisplay(in:box,to:bitmap)
        for page in [answerPage,quotePreview].compactMap({$0}) where !page.isHidden && page.frame.intersects(box) {
            let target=page.frame.offsetBy(dx:-box.minX,dy:-box.minY)
            let snapshot=try await page.takeSnapshot(configuration:nil)
            guard bar.isVisible,bar.frame==frame,!page.isHidden,let context=NSGraphicsContext(bitmapImageRep:bitmap) else {return nil}
            NSGraphicsContext.saveGraphicsState();NSGraphicsContext.current=context
            snapshot.draw(in:target)
            NSGraphicsContext.restoreGraphicsState()
        }
        return bitmap.cgImage
    }
    func scan(on display:NSScreen,anchored:Bool=true,read:@escaping()async throws->ReadingScope?){
        guard !scanning,!busy else {return}
        let ticket=generation;scanning=true
        Task { @MainActor in
            let result=await Task.detached(priority:.userInitiated){try await read()}.result
            guard self.generation==ticket else {return}
            self.scanning=false;self.show(on:display)
            guard case let .success(value)=result else {self.message("本机文字识别失败，请重新框选或放大原文。",sticky:true);return}
            guard let scope=value else {self.message("未能截取这块画面。请检查屏幕录制权限，或换一份允许截图的资料。",sticky:true);return}
            guard !scope.lines.isEmpty || scope.crop != nil else {self.message("没有识别到文字。请按 ⌥⇧S 框选完整公式。",sticky:true);return}
            guard scope.lines.count<=120,scope.quote.utf16.count<=12000 else {self.message("请重新框选一小段原文或公式。");return}
            self.select(scope,on:display,anchored:anchored)
        }
    }
    // One Enter owns one capture. Never answer a changed draft, a late capture
    // from a different Space, or a request reconnected after a disconnect.
    func readForQuestion(_ question:String,on display:NSScreen,purpose:Purpose = .question,read:@escaping()async throws->(ReadingScope,Paper?)?){
        let previous=current?.automatic==true && anchored ? history : []
        let previousTurn=lastTurn,previousSource=current?.source,previousLocation=current?.location
        let revision=connectionRevision
        clear();prepare(display);let ticket=generation
        busy=true;anchored=true;message(purpose == .lesson ? "正在本机识别画面…" : "正在本机识别当前画面，仅发送文字…",sticky:true)
        Task { @MainActor in
            let result=await Task.detached(priority:.userInitiated){try await read()}.result
            guard generation==ticket else {return}
            busy=false
            guard anchored,!workspaceHidden,!composing,connected,revision==connectionRevision,field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)==question else {
                anchored=false;message("画面、连接或问题已变化，未发送。请重新按回车。",sticky:true);return
            }
            guard case let .success(value)=result,case .some((var scope,let paper))=value else {
                anchored=false;message("未能读取画面，请检查录屏权限或框选原文。",sticky:true);return
            }
            guard !scope.lines.isEmpty,scope.lines.count<=120,scope.quote.utf16.count<=12000 else {
                anchored=false;message("无法提取可用文字，请框选需要看的部分。",sticky:true);return
            }
            scope.automatic=true
            if !previous.isEmpty,previousSource?.key==scope.source.key,previousSource?.title==scope.source.title,previousLocation==scope.location {
                history=previous;lastTurn=previousTurn
            }
            canvas.scope=scope;canvas.paper=paper;hint()
            if purpose == .question {submitQuestion(question,scope:scope)}
            else if scope.wholeScreen {screenPreview=true;refreshAction();preview()}
            else {sendLesson()}
        }
    }
    func select(_ scope:ReadingScope,on display:NSScreen,anchored:Bool=true){
        clear();prepare(display);show(on:display)
        guard (!scope.lines.isEmpty || scope.crop != nil),scope.lines.count<=120,scope.quote.utf16.count<=12000 else {message("请重新框选一小段原文或公式。");return}
        self.anchored=anchored;canvas.scope=scope
        if let png=scope.crop?.png,let data=Data(base64Encoded:png){excerpt.image=NSImage(data:data)}
        hint()
        preview()
        let frame=display.visibleFrame,area=scope.area.insetBy(dx:-12,dy:-12)
        if anchored && bar.frame.intersects(area){
            finishResize()
            let top=frame.maxY-bar.frame.height-10,bottom=frame.minY+10
            originalPosition=NSPoint(x:bar.frame.minX,y:bar.frame.maxY);placing=true
            bar.setFrameOrigin(NSPoint(x:bar.frame.minX,y:area.midY>frame.midY ? bottom : top));placing=false
            canvas.toolbar=bar.frame
        }
    }
    private func present(_ result:Annotation,latex:String,at place:CGRect?){
        onPaper=place != nil && !workspaceHidden
        canvas.writeNote=onPaper
        if let place,onPaper {
            canvas.present(result,at:place)
        }else{
            layer.orderOut(nil);canvas.answer=result
        }
        if !onPaper || !latex.isEmpty,formula==nil {formula=makePage()}
        formula?.display(latex,message:onPaper ? "" : result.message,steps:onPaper ? [] : result.steps,diagram:onPaper ? nil : result.diagram)
        syncOverlay()
    }
    private func notifyLesson(_ text:String){
        guard !workspaceHidden,bar.isVisible || bubble.isVisible else {return}
        let panel=bubble.isVisible || folding ? bubble : bar,frame=(panel.screen ?? screen).visibleFrame
        caption.stringValue=text
        let width=min(frame.width-16,420,ceil(caption.intrinsicContentSize.width)+32)
        let y=panel.frame.minY-39
        let rect=CGRect(x:panel.frame.midX-width/2,y:y<frame.minY ? panel.frame.maxY+7 : y,width:width,height:32)
        notice.setFrame(fitted(rect,in:frame),display:true)
        notice.contentView?.layer?.backgroundColor=(theme.map{WorkspaceAppearance.color($0.paper)} ?? NSColor.windowBackgroundColor).cgColor
        caption.frame=CGRect(x:10,y:7,width:width-20,height:18)
        notice.orderFrontRegardless();noticeID+=1;let ticket=noticeID
        DispatchQueue.main.asyncAfter(deadline:.now()+6){[weak self] in
            if self?.noticeID==ticket {self?.notice.orderOut(nil)}
        }
    }
    @objc func saveNote(){
        guard !savingNote,noteResult.isEmpty,!busy,!pairing,!editing,!workspaceHidden,recallIndex==nil,
              !composing,let answer=canvas.answer,history.count>=2,let question=history[history.count-2]["content"] as? String else {return}
        guard connected else {connect();return}
        let ticket=noteID
        savingNote=true;statusText(status.stringValue)
        // Snapshot this turn only. A new draft, image consent and the desktop transcript stay local.
        send(["op":"note","id":ticket.uuidString,"question":question,"answer":answer.explanation,"topic":noteTopic]){[weak self] value,error in
            guard let self else {return}
            var result=""
            if let reply=value as? Object,reply["saved"] as? Bool==true,let title=reply["title"] as? String {
                let verb=reply["duplicate"] as? Bool==true ? "已有相同内容" : reply["created"] as? Bool==true ? "已新建笔记" : "已补充笔记"
                result="\(verb)《\(title)》"
            }
            if self.noteID==ticket {
                self.savingNote=false;self.noteResult=result;self.statusText(self.status.stringValue)
            }
            self.notifyLesson(result.isEmpty ? error ?? "笔记未保存，请重试。" : result)
        }
    }
    @objc func sendLesson(){
        guard !folding,!workspaceHidden,!generating,!busy,!picking,!scanning,!editing,!pairing,!permissionIssue,!composing,recallIndex==nil else {return}
        let prompt=field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
        guard prompt.utf16.count<=2000 else {message("请将问题缩短至 2000 字以内。");return}
        let reference=quotedScope,selectionID=current?.id
        guard let scope=reference ?? current,!scope.wholeScreen || canvas.answer != nil || confirmingScreen else {
            guard connected else {connect();return}
            prepareScope(prompt,.lesson);return
        }
        let fallback=scope.wholeScreen ? (canvas.answer==nil ? "请详细讲解屏幕上的主要学习内容，忽略界面和其他窗口中的无关文字。" : "请围绕这次问答详细讲解原理和关键步骤。") : "请详细讲解选中的内容，解释关键步骤和依据。"
        let question=prompt.isEmpty ? fallback : prompt
        let attached=reference==nil && attaching
        guard attached || (!scope.lines.isEmpty && !scope.needsImage(for:question)) else {
            message("请先校对文字或勾选「附框选图」。",sticky:true);return
        }
        guard connected else {connect();return}
        var payload:Object=["op":"lesson","question":question]
        var quote=attached && !scope.reviewed ? "" : scope.quote
        if scope.wholeScreen,let answer=canvas.answer {
            // Only the lines actually referenced in this turn, never unrelated desktop text.
            quote=answer.lineIDs.sorted().compactMap{scope.lines.indices.contains($0-1) ? scope.lines[$0-1].text : nil}.joined(separator:"\n")
        }
        if attached {payload["cropPng"]=scope.crop?.png;attachment.state = .off}
        if history.count>=2,let last=history.last?["content"] as? String,let asked=history[history.count-2]["content"] as? String {
            let turn="上次提问：\(asked)\n上次讲解：\(last)"
            if scope.wholeScreen && quote.isEmpty {quote=turn}
            else if turn.utf16.count<=15000 {payload["previousTurn"]=turn}
        }
        payload["quote"]=quote
        screenPreview=false
        generating=true;preview()
        // This job belongs to the workbench and survives changing or clearing the selection.
        send(payload){[weak self] value,error in
            guard let self else {return}
            self.generating=false
            guard (value as? Object)?["saved"] as? Bool == true else {
                self.notifyLesson(error ?? "讲解未保存，请重试。");return
            }
            if self.current?.id == scope.id {self.savedLessonScope=scope.id}
            if self.recallIndex==nil,!self.composing,self.current?.id==selectionID,self.quotedText==reference?.quote,self.field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)==prompt {
                self.field.stringValue="";self.quotes["live"]=nil;self.hint();self.preview()
            }
            self.notifyLesson("讲解已生成，可在 Whyboard 查看")
        }
    }
    @objc func ask(){
        guard !folding,!busy,!picking,!scanning,!pairing,!workspaceHidden,!composing else {return}
        if editing {applyReview();return}
        if permissionIssue {
            if CGPreflightScreenCaptureAccess(){captureAccessReady()}
            else {openCaptureSettings()}
            return
        }
        let question=field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !question.isEmpty else {bar.makeFirstResponder(field);return}
        guard question.utf16.count<=2000 else {message("请将问题缩短至 2000 字以内。");return}
        if let index=recallIndex {askFromHistory(question,about:entries[index]);return}
        if let reference=quotedScope {
            guard !Annotation.requestsInk(question) else {message("引用没有原文位置，请重新框选后标注。");return}
            submitQuestion(question,scope:reference);return
        }
        guard let scope=current,!scope.automatic else {
            guard connected else {connect();return}
            prepareScope(question,.question);return
        }
        submitQuestion(question,scope:scope)
    }
    private func askFromHistory(_ question:String,about item:LocalStore.Entry){
        guard !Annotation.requestsInk(question) else {message("历史记录没有原文位置，请重新框选后标注。");return}
        guard connected else {connect();return}
        // The saved text has no current screen coordinates. Never consult the live
        // selection, attachment checkbox or screen capture path for this request.
        let reference=quotedText,latex=reference==nil ? item.latex : ""
        var text=(reference ?? item.quote).trimmingCharacters(in:.whitespacesAndNewlines)
        if !latex.isEmpty,!text.contains(latex) {text=([latex,text].filter{!$0.isEmpty}).joined(separator:"\n")}
        let turns=recallHistory
        if text.isEmpty {text=turns.isEmpty ? item.question : "未保存原文，请参考历史问答。"}
        guard !text.isEmpty,text.utf16.count<=12000 else {message("这条记录的原文无法使用，请重新框选。");return}
        let scope=ReadingScope(source:Source(title:item.source,url:nil),location:item.location,lines:[.init(text:text,rect:.zero)])
        let ticket=generation
        busy=true;recallCollapsed=false;message("正在追问这条记录…",sticky:true)
        send(scope.request(question,history:turns)){[weak self] value,error in
            guard let self,self.generation==ticket else {return}
            self.busy=false
            let active=self.recallIndex.map{self.entries[$0].id==item.id} ?? false
            guard let result=Annotation(value,scope:scope),let annotation=value as? Object else {
                self.message(error ?? "未能读取回复，请重试。");return
            }
            let session=item.session.isEmpty ? item.id : item.session
            self.quotes[item.id]=nil
            let next=LocalStore.Entry(source:item.source,question:question,quote:reference ?? item.quote,answer:"",explanation:result.explanation,
                timestamp:Date().timeIntervalSince1970,latex:latex,annotation:annotation,session:session,parent:item.id,
                documentKey:item.documentKey,location:item.location)
            if active {
                if !self.composing,self.field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)==question {self.field.stringValue=""}
                // The oldest record can age out of the journal during this very exchange.
                self.recallHistory=Array((turns+next.turns).suffix(8))
                self.entries.insert(next,at:0);self.entries=Array(self.entries.prefix(LocalStore.limit))
                self.recallIndex=0;self.hint();self.displayEntry()
            }else{
                if self.recallDrafts[item.id]?.trimmingCharacters(in:.whitespacesAndNewlines)==question {self.recallDrafts[item.id]=nil}
                self.preview()
            }
            let record:Object=["id":next.id,"session":session,"parent":item.id,"key":item.documentKey,"title":item.source,
                "loc":item.location,"text":question,"quote":next.quote,"ai":result.explanation,"annotation":annotation,"latex":latex]
            self.save(record){[weak self] ok in
                if !ok {self?.message("追问未保存，请检查本机记录。")}
                else if !active {self?.notifyLesson("追问已完成，可在最近问答查看")}
            }
        }
    }
    private func submitQuestion(_ question:String,scope:ReadingScope){
        // Retained ink is for reading only; never reuse unverified positions.
        if movementCheck != nil {moved()}
        let mark=Annotation.requestsInk(question)
        if mark && !anchored {message("原文已移动，标注请重新框选。仍可直接提问。",sticky:true);return}
        let citing=quotedText != nil
        let attached = !citing && attaching
        guard attached || (!scope.lines.isEmpty && !scope.needsImage(for:question)) else {
            message("请勾选「附框选图」再发送，避免误读。",sticky:true);return
        }
        guard connected else {connect();return}
        if !scope.automatic {collapsed=false}
        let ticket=generation;busy=true;message(attached ? "AI 正在阅读框内原图…" : scope.wholeScreen ? "AI 正在阅读屏幕文字…" : "AI 正在阅读选区文字…",sticky:true)
        if !citing && anchored && canvas.paper==nil && !Annotation.prefersPanel(question) {
            samplePaper?(scope,layer.screen ?? screen){ [weak self] paper in
                guard let self,self.anchored,self.generation==ticket,self.current?.id==scope.id else {return}
                self.canvas.paper=paper
            }
        }
        send(scope.request(question,history:history,attach:attached)){[weak self] value,error in
            guard let self,self.generation==ticket else {return}
            self.busy=false
            guard let result=Annotation(value,scope:scope,attached:attached) else {self.message(error ?? "未能读取回复，请重试。",sticky:true);return}
            if citing {
                // Commit the new text source only after a successful reply. A failed
                // request can still be retried or dismissed with the old crop intact.
                self.quotes["live"]=nil;self.anchored=false;self.canvas.paper=nil;self.movementCheck=nil
                self.canvas.scope=scope;self.excerpt.image=nil;self.attachment.state = .off;self.screenPreview=false
            }
            self.noteID=UUID();self.savingNote=false;self.noteResult="";self.noteTopic=(value as? Object)?["topic"] as? String ?? ""
            self.history.append(contentsOf:[["role":"user","content":question],["role":"assistant","content":result.explanation]])
            self.history=Array(self.history.suffix(8))
            if !self.composing,self.field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)==question {self.field.stringValue=""}
            if attached {self.attachment.state = .off}
            if let latex=result.latex {
                // Keep a usable text anchor even when Vision saw no lines. Subsequent
                // questions can rely on the transcription without resending the image.
                if !scope.reviewed || scope.lines.isEmpty || (scope.lines.count==1 && scope.lines.first?.text==self.transcription) {
                    let prose=scope.reviewLines.filter{!ReadingScope.hasMath($0.text) && $0.text.filter(\.isLetter).count>=4}
                    let anchor=result.targets.reduce(CGRect.null){$0.union($1)}
                    self.canvas.scope?.lines=(prose.map(\.text).joined(separator:"\n").utf16.count+latex.utf16.count<12000 && prose.count<120 ? prose : [])+[.init(text:latex,rect:anchor.isNull ? scope.area : anchor)]
                    self.canvas.scope?.reviewed=true
                }
            }
            let latex=result.latex ?? (attached || citing ? "" : self.transcription ?? "")
            let writing=Annotation.requestsWriting(question)
            let brief=latex.isEmpty && result.body.count<=88 && result.diagram==nil && !Annotation.prefersPanel(question)
            let located = !scope.wholeScreen || !result.targets.isEmpty
            let draw=mark && !Annotation.prefersPanel(question) && result.style != .none && !result.targets.isEmpty
            let place=self.anchored && (located || writing) && (draw || writing || brief) ? self.canvas.freeSpace(for:result,toolbar:self.compactToolbar)?.rect : nil
            self.canvas.drawMarks=draw
            self.present(result,latex:latex,at:place)
            self.refreshAction()
            self.messageID+=1;self.hint();self.preview()
            if writing && place==nil && !draw && self.anchored {self.notifyLesson("没有合适的落笔位置，回答已放在框内")}
            if mark && !self.anchored {self.message("原文已移动，未落笔。标注请重新框选。",sticky:true)}
            var record=(self.current ?? scope).record(question,answer:result.explanation)
            let id=UUID().uuidString,session=self.lastTurn?.session ?? scope.id
            record["id"]=id;record["session"]=session;record["parent"]=self.lastTurn?.id ?? ""
            self.lastTurn=(id,session)
            record["latex"]=self.transcription
            if let content=value as? Object {record["annotation"]=content}
            self.save(record){ [weak self] ok in
                if !ok,self?.generation==ticket {self?.message("旁批未保存，请检查本机记录。")}
            }
        }
    }
}

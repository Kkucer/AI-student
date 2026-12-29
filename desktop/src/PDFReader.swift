import AppKit
import PDFKit

/// A selection in a PDF opened explicitly by the student. Its page and source
/// travel with the selection even when OCR finishes after another window opens.
struct PDFExcerpt {
    let source: Source
    let page: Int
    var quote: String
    var image: CGImage?
    var cropInView:NSRect?

    var info:Object {
        var item=source.info
        item["loc"]="第 \(page) 页"
        item["quote"]=quote
        item["explicit"]=true
        if let image {
            item["image"]=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:])?.base64EncodedString()
        }
        return item
    }

    static func selection(in view:PDFView)->PDFExcerpt? {
        guard let document=view.document, let url=document.documentURL,
              let selection=view.currentSelection, let page=selection.pages.first,
              let text=selection.string?.trimmingCharacters(in:.whitespacesAndNewlines), !text.isEmpty else { return nil }
        return PDFExcerpt(source:Source(title:url.lastPathComponent,url:url),page:document.index(for:page)+1,quote:text)
    }

    // Keep PDFKit's glyphs (including primes and superscripts) when the page provides text.
    static func textScope(_ rect:NSRect,in view:PDFView)->ReadingScope? {
        guard let window=view.window,let document=view.document,document.allowsCopying,let url=document.documentURL,
              let page=view.page(for:CGPoint(x:rect.midX,y:rect.midY),nearest:false) else {return nil}
        let area=rect.standardized.intersection(view.visibleRect).intersection(view.convert(page.bounds(for:view.displayBox),from:page).standardized)
        guard area.width>=5,area.height>=5,let selection=page.selection(for:view.convert(area,to:page).standardized) else {return nil}
        let lines=selection.selectionsByLine().compactMap { part -> Source.Line? in
            let box=view.convert(part.bounds(for:page),from:page).standardized.intersection(area)
            guard !box.isEmpty,let text=part.string?.trimmingCharacters(in:.whitespacesAndNewlines),!text.isEmpty else {return nil}
            return .init(text:text,rect:window.convertToScreen(view.convert(box,to:nil)))
        }
        guard !lines.isEmpty,!lines.contains(where:{$0.text.contains("\u{FFFD}")}) else {return nil}
        return ReadingScope(source:Source(title:url.lastPathComponent,url:url),location:"第 \(document.index(for:page)+1) 页",lines:lines)
    }

    static func region(_ rect:NSRect,in view:PDFView)->PDFExcerpt? {
        guard let document=view.document,let url=document.documentURL,
              let page=view.page(for:NSPoint(x:rect.midX,y:rect.midY),nearest:false) else { return nil }
        let box=view.convert(page.bounds(for:view.displayBox),from:page).standardized
        let part=rect.standardized.intersection(view.visibleRect).intersection(box)
        guard part.width>=5,part.height>=5,box.width>0,box.height>0 else { return nil }
        // PDFKit applies crop box and rotation to both the page on screen and its thumbnail.
        let factor=min(3,3400/max(box.width,box.height))
        let pageImage=page.thumbnail(of:NSSize(width:box.width*factor,height:box.height*factor),for:view.displayBox)
        guard let raster=pageImage.cgImage(forProposedRect:nil,context:nil,hints:nil) else { return nil }
        let xScale=CGFloat(raster.width)/box.width, yScale=CGFloat(raster.height)/box.height
        let top=view.isFlipped ? part.minY-box.minY : box.maxY-part.maxY
        let pixels=CGRect(x:(part.minX-box.minX)*xScale,y:top*yScale,width:part.width*xScale,height:part.height*yScale)
        guard let crop=raster.cropping(to:pixels.integral) else {return nil}
        return PDFExcerpt(source:Source(title:url.lastPathComponent,url:url),page:document.index(for:page)+1,quote:"",image:crop,cropInView:part)
    }
}

private final class RegionPicker:NSView {
    var finish:((NSRect?)->Void)?
    private var start:NSPoint = .zero
    private var region:NSRect = .zero
    override var acceptsFirstResponder:Bool {true}
    override func resetCursorRects(){addCursorRect(bounds,cursor:.crosshair)}
    override func mouseDown(with event:NSEvent){start=convert(event.locationInWindow,from:nil)}
    override func mouseDragged(with event:NSEvent){
        let point=convert(event.locationInWindow,from:nil)
        region=NSRect(x:min(start.x,point.x),y:min(start.y,point.y),width:abs(start.x-point.x),height:abs(start.y-point.y))
        needsDisplay=true
    }
    override func mouseUp(with event:NSEvent){mouseDragged(with:event);finish?(region)}
    override func cancelOperation(_ sender:Any?){finish?(nil)}
    override func draw(_ dirtyRect:NSRect){
        let shade=NSBezierPath(rect:bounds)
        shade.appendRect(region);shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.2).setFill();shade.fill()
        NSColor.systemYellow.setStroke();NSBezierPath(rect:region).stroke()
    }
}

final class PDFReader:NSObject,NSWindowDelegate {
    let window:NSWindow
    let view=PDFView()
    var onFocus:((Source)->Void)?
    var onClose:(()->Void)?
    var onLayoutChange:(()->Void)?
    private var picker:RegionPicker?
    var source:Source? {
        guard let url=view.document?.documentURL else {return nil}
        return Source(title:url.lastPathComponent,url:url)
    }

    init(frame:NSRect){
        window=NSWindow(contentRect:frame,styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        super.init()
        window.isReleasedWhenClosed=false
        window.delegate=self
        window.contentView=view
        view.autoScales=true
        view.displayMode = .singlePageContinuous
        for name in [Notification.Name.PDFViewPageChanged,.PDFViewScaleChanged] {
            NotificationCenter.default.addObserver(self,selector:#selector(pageChanged),name:name,object:view)
        }
    }
    @objc private func pageChanged(){onLayoutChange?()}

    func open(_ pdf:PDFDocument,location:String="",quote:String=""){
        if view.document?.documentURL != pdf.documentURL || view.document==nil {view.document=pdf}
        guard let document=view.document else {return}
        window.title=document.documentURL?.lastPathComponent ?? "PDF"
        window.makeKeyAndOrderFront(nil)
        guard let number=Source.pageNumber(location) ?? Source.page(for:quote,in:document),
              number<=document.pageCount,let page=document.page(at:number-1) else {return}
        view.go(to:page)
        if !quote.isEmpty,let hit=document.findString(String(quote.prefix(120)),withOptions:.caseInsensitive).first(where:{$0.pages.contains(page)}){
            view.setCurrentSelection(hit,animate:false);view.scrollSelectionToVisible(nil)
        }else{view.clearSelection()}
    }

    func windowDidBecomeKey(_ notification:Notification){if let source {onFocus?(source)}}
    func windowDidMove(_ notification:Notification){onLayoutChange?()}
    func windowDidResize(_ notification:Notification){onLayoutChange?()}
    func windowDidMiniaturize(_ notification:Notification){onLayoutChange?()}
    func windowWillClose(_ notification:Notification){picker?.finish?(nil);onClose?()}

    func selectRegion(_ completion:@escaping(PDFExcerpt?)->Void){
        guard picker==nil else {return}
        let overlay=RegionPicker(frame:view.bounds)
        picker=overlay
        let title=window.title
        window.title="在一页内拖动框选 · 按 Esc 取消"
        overlay.autoresizingMask=[.width,.height]
        view.addSubview(overlay)
        window.makeKeyAndOrderFront(nil);window.makeFirstResponder(overlay)
        overlay.finish={ [weak self,weak overlay] rect in
            guard let self,let overlay else {return}
            let area=rect.map { self.view.convert($0,from:overlay) }
            overlay.removeFromSuperview();self.picker=nil
            self.window.title=title;self.window.makeFirstResponder(self.view)
            completion(area.flatMap { rect in
                guard var excerpt=PDFExcerpt.region(rect,in:self.view) else {return nil}
                excerpt.quote=PDFExcerpt.textScope(rect,in:self.view)?.quote ?? ""
                return excerpt
            })
        }
    }
}

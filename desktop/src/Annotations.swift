import AppKit

enum Handwriting {
    static func pen(_ size:CGFloat)->NSFont {
        NSFont(name:"HanziPenSC-W3",size:size) ?? NSFont(name:"STKaitiSC-Regular",size:size) ?? .systemFont(ofSize:size)
    }
}

// Only explicit rectangular selections can carry an image. Never serialize desktop geometry.
struct ReadingCrop {
    let area:CGRect
    let png:String

    init?(_ image:CGImage,in area:CGRect) {
        guard !area.isEmpty else {return nil}
        // Repaint to strip metadata. Leave room for text/history in the 1 MB socket frame.
        let side=max(image.width,image.height)
        var scale=min(1.0,1800.0/Double(side))
        for _ in 0..<6 {
            let w=max(1,Int(Double(image.width)*scale)),h=max(1,Int(Double(image.height)*scale))
            guard let ctx=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue) else {return nil}
            let rect=CGRect(x:0,y:0,width:w,height:h)
            ctx.setFillColor(gray:1,alpha:1);ctx.fill(rect);ctx.interpolationQuality = .high;ctx.draw(image,in:rect)
            guard let raster=ctx.makeImage(),let data=NSBitmapImageRep(cgImage:raster).representation(using:.png,properties:[:]) else {return nil}
            if data.count<=560_000 {self.area=area;png=data.base64EncodedString();return}
            scale *= min(0.85,sqrt(510_000/Double(data.count)))
        }
        return nil
    }
}

struct ReadingScope {
    let id=UUID().uuidString
    let source:Source
    let location:String
    var lines:[Source.Line]
    var crop:ReadingCrop?
    var reviewed=false
    var wholeScreen=false
    var automatic=false
    var fromReader=false
    // The display image is only used by Vision and Paper. Do not put it in a
    // ReadingCrop, and never persist an unrelated desktop transcript in history.
    static func screenText(_ rows:[Source.Line],question:String,in frame:CGRect)->ReadingScope {
        let sensitive=#"(?i)(?:密码|验证码|口令|密钥|password|passcode|bearer\s|api[_ -]?key|access[_ -]?token|sk-[\w-]{12,}|\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b)"#
        var lines=rows.filter{!$0.text.isEmpty && $0.text.range(of:sensitive,options:.regularExpression)==nil}
        // On dense desktops keep matches and their neighbours, including lines
        // at the bottom. Return them in reading order so line IDs stay stable.
        lines.sort{$0.rect.midY == $1.rect.midY ? $0.rect.minX<$1.rect.minX : $0.rect.midY>$1.rect.midY}
        if lines.count>120 || lines.reduce(0,{$0+$1.text.utf16.count+1})>12000 {
            func pairs(_ value:String)->Set<String>{
                let s=value.lowercased();return Set(zip(s,s.dropFirst()).map{String([$0,$1])})
            }
            let words=pairs(question)
            let focus=question.contains("下方") || question.contains("下面") || question.contains("底部") ? frame.minY : question.contains("上方") || question.contains("顶部") ? frame.maxY : frame.midY
            let matches=lines.map{pairs($0.text).intersection(words).count}
            let scores=lines.indices.map{ i -> CGFloat in
                let nearby=matches[max(0,i-2)...min(i+2,lines.count-1)].max() ?? 0
                return CGFloat(4*matches[i]+nearby)-abs(lines[i].rect.midY-focus)/frame.height
            }
            var kept=[Int](),budget=12000
            for i in lines.indices.sorted(by:{scores[$0]>scores[$1]}) {
                let size=lines[i].text.utf16.count+1
                if size<=budget {kept.append(i);budget-=size}
                if kept.count==120 {break}
            }
            lines=kept.sorted().map{lines[$0]}
        }
        return ReadingScope(source:Source(title:"当前屏幕",url:nil),location:"",lines:lines,wholeScreen:true,automatic:true)
    }
    var quote:String { lines.map(\.text).joined(separator:"\n") }
    var area:CGRect { crop?.area ?? lines.reduce(CGRect.null){$0.union($1.rect)} }
    // A text recognizer can split a fraction across several unrelated rows. Treat
    // these as a cue to read the image, never as a reconstructed equation.
    static func hasMath(_ text:String)->Bool {
        text.range(of:#"[∫∑√∞∂∇≠≤≥≈²³=＝^]|(?:^|[^a-z])(?:d[xyztur]|lim|sin|cos|ln)(?![a-z])|公式|微分|导数|积分|极限|分式|根号|方程|斜率|上下限|[a-zA-Z][′']|[a-zA-Z0-9]\s*[+−→]\s*[a-zA-Z0-9（(]|\b[a-zA-Z]\s*-\s*[a-zA-Z]\b"#,options:.regularExpression) != nil
    }
    var needsMathReview:Bool {crop != nil && !reviewed && (lines.isEmpty || Self.hasMath(quote))}
    // Group the small, stacked fragments Vision returns for one displayed equation.
    // Keep the source bounds so the proofreader can show the actual glyphs instead.
    var reviewLines:[Source.Line] {
        guard needsMathReview else {return lines}
        var rows=[Source.Line]()
        for line in lines {
            let short=line.text.count<45 && line.text.unicodeScalars.filter{$0.properties.isIdeographic}.count<4
            let fragment=short && (Self.hasMath(line.text) || line.text.count<=3 || line.text.range(of:#"^[\s+−—=\-()（）\[\]xyzC0-9]+$"#,options:.regularExpression) != nil)
            guard fragment else {rows.append(line);continue}
            var box=line.rect
            if let last=rows.last,last.text.isEmpty,last.rect.insetBy(dx:-area.width,dy:-max(10,box.height*0.6)).intersects(box){
                box=box.union(last.rect);rows.removeLast()
            }
            rows.append(.init(text:"",rect:box))
        }
        return rows
    }
    func needsImage(for question:String)->Bool {
        crop != nil && !reviewed && (needsMathReview || Self.hasMath(question) || question.range(of:"识别|转写|抄录|提取|latex|ocr",options:[.regularExpression,.caseInsensitive]) != nil)
    }
    func request(_ question:String,history:[Object],attach:Bool=false)->Object {
        let text=attach && crop != nil && !reviewed ? [] : lines.map(\.text)
        var request:Object=["mode":"annotate","lines":text,"question":question,"history":Array(history.suffix(8))]
        if wholeScreen {request["screen"]=true}
        else if attach {request["cropPng"]=crop?.png}
        return ["op":"model","request":request]
    }
    func record(_ question:String,answer:String)->Object {
        var info=source.info
        info["session"]=id;info["loc"]=location;info["quote"]=wholeScreen ? "" : quote
        info["text"]=question;info["ai"]=answer
        return info
    }
}

struct Annotation {
    enum Style:String {case none,underline,circle,highlight}
    // Never let an unsolicited style from a model authorize drawing on the document.
    static func requestsInk(_ question:String)->Bool {
        let text=question.lowercased()
        let verbs=#"标注|标记|标出|标一下|标重点|画重点|划重点|圈出|圈一下|圈起来|画圈|圈画|下划线|划线|画线|划出|高亮|在原文.{0,4}[画标划]|\b(?:highlight|annotate|underline|circle)\b"#
        guard text.range(of:verbs,options:.regularExpression) != nil else {return false}
        if text.range(of:#"(?:解释|已有|原有|这些|这个|为什么|怎么理解|什么是).{0,8}(?:高亮|标注|标记|批注|下划线|圈出)|(?:高亮|标注|标记|批注|下划线|圈出)的(?:地方|部分|内容|词|句|公式)"#,options:.regularExpression) != nil {return false}
        return text.range(of:#"(?:不|别|勿|禁止|无需|取消|停止|去掉|不要|do not|don't|without|no ).{0,10}(?:"#+verbs+")",options:.regularExpression)==nil
    }
    static func prefersPanel(_ question:String)->Bool {
        let text=question.replacingOccurrences(of:#"(?:不要|别|不用|不想).{0,5}(?:对话框|小?窗口|弹窗|框里|框内)"#,with:"",options:.regularExpression)
        return text.range(of:#"对话框|窗口里|框[内里]回答|只识别|只转写|(?:别|不(?!懂|明白|理解|知道|会不会)|勿|禁止|无需)[^，。；,;]{0,10}(?:写|画|标|圈|划|旁批|屏幕|原文|批注|注释)"#,options:.regularExpression) != nil
    }
    static func requestsWriting(_ question:String)->Bool {
        !prefersPanel(question) && question.range(of:#"(?:屏幕|原文|旁边|边上|空白|留白|旁侧|旁批|页边|旁注|上面).{0,10}(?:写|画|解答|讲解|解释|批注|注释)|(?:写|画|解答|讲解|解释|批注|注释).{0,10}(?:屏幕|原文旁|旁边|边上|空白|留白|页边|上面)|手写|旁批|旁注|批注|加.{0,3}注释|别弹窗|不要弹窗|不要小窗口"#,options:.regularExpression) != nil
    }
    enum Ink:String {
        case blue,mint,violet,gold,red
        func color(dark:Bool)->NSColor {
            let rgb:Int
            switch self {
            case .blue: rgb=dark ? 0x8ED4FF : 0x3872D7
            case .mint: rgb=dark ? 0x81E5CA : 0x119582
            case .violet: rgb=dark ? 0xC8B5FF : 0x8260CE
            case .gold: rgb=dark ? 0xFFDA87 : 0xEBA629
            case .red: rgb=dark ? 0xFF9896 : 0xD95057
            }
            return NSColor(srgbRed:CGFloat(rgb>>16)/255,green:CGFloat(rgb>>8 & 255)/255,blue:CGFloat(rgb & 255)/255,alpha:1)
        }
    }
    let style:Style
    let ink:Ink
    let targets:[CGRect]
    let lineIDs:[Int]
    let message:String
    let latex:String?
    let steps:[String]
    let diagram:Diagram?
    var body:String {([message]+steps.enumerated().map{"\($0.offset+1). \($0.element)"}).joined(separator:"\n")}
    var explanation:String { (latex.map{"原式：\($0)\n"} ?? "")+body }

    struct Diagram:Codable {
        struct Point:Codable {let x:Int,y:Int,label:String}
        struct Edge:Codable {let from:Int,to:Int,arrow:Bool}
        let points:[Point],edges:[Edge]
        var valid:Bool {
            (2...10).contains(points.count) && (1...16).contains(edges.count) &&
            points.allSatisfy{(0...100).contains($0.x) && (0...100).contains($0.y) && $0.label.count<=8} &&
            edges.allSatisfy{(1...points.count).contains($0.from) && (1...points.count).contains($0.to) && $0.from != $0.to}
        }
        func draw(in rect:CGRect,ink:NSColor,accent:NSColor){
            let nodes=points.map{CGPoint(x:rect.minX+CGFloat($0.x)*rect.width/100,y:rect.minY+CGFloat($0.y)*rect.height/100)}
            for edge in edges {
                let a=nodes[edge.from-1],b=nodes[edge.to-1],angle=atan2(b.y-a.y,b.x-a.x)
                let path=NSBezierPath();path.lineWidth=1.8;path.lineCapStyle = .round;path.move(to:a);path.line(to:b)
                if edge.arrow {
                    for delta in [-0.42,0.42] as [CGFloat] {path.move(to:b);path.line(to:CGPoint(x:b.x-10*cos(angle+delta),y:b.y-10*sin(angle+delta)))}
                }
                ink.setStroke();path.stroke()
            }
            var used=[CGRect]()
            for (index,item) in points.enumerated(){
                let p=nodes[index]
                guard !item.label.isEmpty else {continue}
                accent.setFill();NSBezierPath(ovalIn:CGRect(x:p.x-3,y:p.y-3,width:6,height:6)).fill()
                let label=NSAttributedString(string:item.label,attributes:[.font:Handwriting.pen(16),.foregroundColor:ink])
                let s=label.size(),x=max(rect.minX-10,min(rect.maxX+10-s.width,p.x-s.width/2))
                let above=CGRect(origin:CGPoint(x:x,y:p.y+6),size:s),below=above.offsetBy(dx:0,dy:-s.height-12)
                let choices=p.y>=rect.midY ? [above,below] : [below,above]
                let box=choices.first{candidate in !used.contains(where:{$0.intersects(candidate)})} ?? choices[0]
                label.draw(in:box);used.append(box)
            }
        }
    }
    init?(_ reply:Any?,scope:ReadingScope,attached:Bool=false){
        guard let result=reply as? Object,result["kind"] as? String=="annotation",
              let style=Style(rawValue:result["style"] as? String ?? ""),
              let ids=result["lines"] as? [Int],ids.count<=3,ids.allSatisfy({$0>0 && $0<=scope.lines.count}),
              Set(ids).count==ids.count,let message=(result["message"] as? String)?.trimmingCharacters(in:.whitespacesAndNewlines),!message.isEmpty else {return nil}
        var marks=ids.map{scope.lines[$0-1].rect}
        if attached,let crop=scope.crop {
            let area=crop.area
            guard let regions=(result["regions"] ?? [Object]()) as? [Object],regions.count<=3,regions.isEmpty || ids.isEmpty else {return nil}
            for box in regions {
                guard let l=box["left"] as? Int,let r=box["right"] as? Int,let t=box["top"] as? Int,let b=box["bottom"] as? Int,
                      l>=0,l<r,r<=1000,t>=0,t<b,b<=1000 else {return nil}
                marks.append(CGRect(x:area.minX+area.width*CGFloat(l)/1000,y:area.maxY-area.height*CGFloat(b)/1000,
                                    width:area.width*CGFloat(r-l)/1000,height:area.height*CGFloat(b-t)/1000))
            }
            latex=result["latex"] as? String
            if let latex,latex.isEmpty || latex.utf16.count>1200 {return nil}
        }else{
            guard (style == .none || !ids.isEmpty),result["regions"]==nil,result["latex"]==nil else {return nil}
            latex=nil
        }
        guard let steps=(result["steps"] ?? [String]()) as? [String],steps.count<=(style == .none ? 8 : 4),
              steps.allSatisfy({!$0.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty}) else {return nil}
        self.steps=steps
        if let value=result["diagram"] {
            guard let object=value as? Object,let data=try? JSONSerialization.data(withJSONObject:object),let drawing=try? JSONDecoder().decode(Diagram.self,from:data),drawing.valid else {return nil}
            diagram=drawing
        }else{diagram=nil}
        let choices:[Ink]=[.blue,.violet,.mint]
        let automatic:Ink=style == .highlight ? .gold : choices[(ids.first ?? 0)%choices.count]
        ink=Ink(rawValue:result["ink"] as? String ?? "") ?? automatic
        self.style=style;self.message=message;targets=marks;lineIDs=ids
        // The complete formatted answer becomes one history item on the next request.
        guard explanation.utf16.count<=2000 else {return nil}
    }

    func mark(_ rect:CGRect,dark:Bool) {
        let color=ink.color(dark:dark)
        let path=NSBezierPath();path.lineCapStyle = .round;path.lineJoinStyle = .round
        let w=rect.width,h=rect.height
        func point(_ x:CGFloat,_ y:CGFloat)->CGPoint {CGPoint(x:rect.minX+x*w,y:rect.minY+y)}
        switch style {
        case .none:return
        case .underline:
            // A soft dip under the baseline, full pressure at the start, a tapered lift at the end.
            let a=min(1.5,max(0.65,w/170))
            path.move(to:point(0,-2.4))
            path.curve(to:point(1,-1.6),controlPoint1:point(0.22,-2.4-2.4*a),controlPoint2:point(0.68,-1.2+0.8*a))
            path.curve(to:point(0,-4.2),controlPoint1:point(0.75,-3.2+0.65*a),controlPoint2:point(0.32,-5.1-2.4*a))
            path.curve(to:point(0,-2.4),controlPoint1:CGPoint(x:rect.minX-1.4,y:rect.minY-4.2),controlPoint2:CGPoint(x:rect.minX-1.4,y:rect.minY-2.4))
            color.setFill();path.fill()
        case .circle:
            let rx=w*0.5+min(18,max(8,w*0.1)),ry=h*0.5+min(7,max(4,h*0.26))
            let power=min(1,max(0.42,3.5*h/max(1,w)))
            // Trace a tilted loop, lifting the pen just beyond the starting point.
            for i in 0...172 {
                let t=CGFloat(i)/160,angle=(t+0.29)*2*CGFloat.pi
                let x=cos(angle),y=sin(angle)
                let rise=pow(abs(y),power)*(y<0 ? -1 : 1)
                let p=CGPoint(x:rect.midX+rx*x+1.1*y,y:rect.midY+ry*rise+1.2*x+0.7*sin(3*angle)+1.9*(t-0.5))
                if i==0 {path.move(to:p)}else{path.line(to:p)}
            }
            color.setStroke();path.lineWidth=1.9;path.stroke()
        case .highlight:
            path.move(to:point(0,0));path.curve(to:point(1,h*0.08),controlPoint1:point(0.26,-1.4),controlPoint2:point(0.74,1.2))
            path.line(to:CGPoint(x:rect.maxX+3,y:rect.maxY-1))
            path.curve(to:CGPoint(x:rect.minX+2,y:rect.maxY-1.5),controlPoint1:point(0.62,h+1),controlPoint2:point(0.19,h-2))
            path.close();color.withAlphaComponent(dark ? 0.26 : 0.33).setFill();path.fill()
        }
    }

}

// A separate window keeps the live answer and its ink visible under the picker.
final class ScreenRegionPicker:NSView {
    var selectionInk=WorkspaceAppearance.color("ffd335")
    var hintY:CGFloat=0
    var pick:((CGRect?)->Void)? {didSet{drag=nil;start=nil;needsDisplay=true;window?.invalidateCursorRects(for:self)}}
    private var start:CGPoint?
    private var drag:CGRect?
    override var acceptsFirstResponder:Bool {true}
    override func acceptsFirstMouse(for event:NSEvent?)->Bool {true}
    override func resetCursorRects(){if pick != nil {addCursorRect(bounds,cursor:.crosshair)}}
    override func cancelOperation(_ sender:Any?){pick?(nil)}
    override func mouseDown(with event:NSEvent){start=convert(event.locationInWindow,from:nil);needsDisplay=true}
    override func mouseDragged(with event:NSEvent){
        guard let start else {return}
        let end=convert(event.locationInWindow,from:nil)
        drag=CGRect(x:start.x,y:start.y,width:end.x-start.x,height:end.y-start.y).standardized.intersection(bounds)
        needsDisplay=true
    }
    override func mouseUp(with event:NSEvent){
        mouseDragged(with:event)
        guard let window,let drag,drag.width>=6,drag.height>=6 else {pick?(nil);return}
        pick?(window.convertToScreen(convert(drag,to:nil)).integral)
    }
    override func draw(_ dirtyRect:NSRect){
        NSColor.clear.setFill();dirtyRect.fill(using:.copy)
        guard pick != nil else {return}
        let veil=NSBezierPath(rect:bounds)
        if let drag {veil.appendRect(drag);veil.windingRule = .evenOdd}
        NSColor.black.withAlphaComponent(0.18).setFill();veil.fill()
        if let drag {selectionInk.setStroke();let line=NSBezierPath(rect:drag);line.lineWidth=2;line.stroke()}
        else if start==nil {
            let label=NSAttributedString(string:"拖动框选原文或伴读回答  ·  Esc 取消",attributes:[.font:NSFont.systemFont(ofSize:14,weight:.medium),.foregroundColor:NSColor.white])
            let size=label.size(),rect=CGRect(x:bounds.midX-size.width/2,y:hintY,width:size.width,height:size.height)
            NSColor(srgbRed:0.13,green:0.17,blue:0.19,alpha:1).setFill()
            NSBezierPath(roundedRect:rect.insetBy(dx:-16,dy:-9),xRadius:14,yRadius:14).fill();label.draw(in:rect)
        }
    }
}

final class AnnotationView:NSView {
    var drawMarks=true
    var displayBounds:CGRect?
    var origin:CGPoint = .zero
    var toolbar:CGRect = .null {didSet{if oldValue != toolbar {needsDisplay=true}}}
    var scope:ReadingScope? {didSet{needsDisplay=true}}
    var answer:Annotation? {didSet{revealID+=1;revealed=Int.max;noteFrame = .zero;needsDisplay=true}}
    private var revealID=0,revealed=Int.max
    var paused=false {didSet{if paused {revealID+=1;revealed=Int.max;needsDisplay=true}}}
    func present(_ result:Annotation,at place:CGRect){
        answer=result
        noteFrame=place
        let parts=result.steps.count+(result.diagram == nil ? 0 : 1)
        guard parts>0,!paused,!NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else {return}
        let ticket=revealID
        revealed=0
        for i in 1...parts {
            DispatchQueue.main.asyncAfter(deadline:.now()+0.42*Double(i)){[weak self] in
                guard let self,self.revealID==ticket else {return}
                self.revealed=i;self.needsDisplay=true
            }
        }
    }
    var paper:Paper? {didSet{needsDisplay=true}}
    private(set) var noteFrame=CGRect.zero
    var holdPosition=false
    var writeNote=true
    private var writingFrame:CGRect {
        (displayBounds ?? bounds.offsetBy(dx:origin.x,dy:origin.y)).insetBy(dx:12,dy:12)
    }
    func freeSpace(for answer:Annotation,toolbar:CGRect)->(rect:CGRect,dark:Bool)? {
        guard let scope,let paper,!answer.body.contains("$"),!answer.body.contains("\\") else {return nil}
        let target=answer.targets.first ?? scope.area
        var avoid=scope.lines.map{$0.rect.insetBy(dx:answer.style == .circle ? -32 : -20,dy:-10)}+[toolbar.insetBy(dx:-8,dy:-8)]
        if let crop=scope.crop {avoid.append(crop.area.insetBy(dx:-14,dy:-10))}
        for width:CGFloat in [310,242,178,364] {
            let m=writing(answer,color:.black).boundingRect(with:CGSize(width:width,height:CGFloat.greatestFiniteMagnitude),options:[.usesLineFragmentOrigin,.usesFontLeading])
            let diagram=answer.diagram != nil
            let size=CGSize(width:max(diagram ? 294 : 0,ceil(m.width)+4),height:ceil(m.height)+4+(diagram ? 164 : 0))
            guard size.width<=width+5,size.height<=writingFrame.height else {continue}
            if let place=paper.blank(size:size,near:target,avoiding:avoid),writingFrame.contains(place.rect){return place}
        }
        return nil
    }
    private func writing(_ answer:Annotation,color:NSColor,count:Int=Int.max)->NSAttributedString {
        let paragraph=NSMutableParagraphStyle();paragraph.lineSpacing=4;paragraph.paragraphSpacing=5
        let text=([answer.message]+answer.steps.prefix(count).enumerated().map{"\($0.offset+1). \($0.element)"}).joined(separator:"\n")
        return NSAttributedString(string:text,attributes:[.font:Handwriting.pen(answer.steps.isEmpty ? 20 : 18),.foregroundColor:color,.paragraphStyle:paragraph,.kern:0.3])
    }
    override func draw(_ dirtyRect:NSRect){
        if window != nil {NSColor.clear.setFill();dirtyRect.fill(using:.copy)}
        guard scope != nil else {return}
        NSGraphicsContext.saveGraphicsState();defer {NSGraphicsContext.restoreGraphicsState()}
        let transform=NSAffineTransform();transform.translateX(by:-origin.x,yBy:-origin.y);transform.concat()
        guard let answer else {return}
        let dark=effectiveAppearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua
        let accent=answer.ink.color(dark:dark)
        for rect in answer.targets where drawMarks {
            answer.mark(rect,dark:paper?.dark(around:rect) ?? dark)
        }
        guard writeNote else {return}
        let opts:NSString.DrawingOptions=[.usesLineFragmentOrigin,.usesFontLeading]
        let blue=NSColor(srgbRed:0.16,green:0.27,blue:0.60,alpha:1)
        // A repaint (including a step reveal) cannot change the answer's presentation.
        // If the bar moves over the note, relocate only when another safe spot exists.
        if !holdPosition && (noteFrame.isEmpty || noteFrame.intersects(toolbar.insetBy(dx:-8,dy:-8))) {
            if let blank=freeSpace(for:answer,toolbar:toolbar) {noteFrame=blank.rect}
        }
        guard !noteFrame.isEmpty else {return}
        let color=paper?.dark(around:noteFrame)==true ? NSColor(srgbRed:1,green:0.9,blue:0.56,alpha:1) : blue
        let offset:CGFloat=answer.diagram==nil ? 0 : 164
        writing(answer,color:color,count:revealed).draw(with:noteFrame.insetBy(dx:0,dy:offset/2).offsetBy(dx:0,dy:offset/2),options:opts)
        if revealed>answer.steps.count {answer.diagram?.draw(in:CGRect(x:noteFrame.minX+24,y:noteFrame.minY+22,width:noteFrame.width-48,height:120),ink:color,accent:accent)}
    }
}

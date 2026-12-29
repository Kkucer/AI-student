import AppKit
import ScreenCaptureKit

/// A local occupancy map. Retain only the number of busy cells and mean brightness.
struct Paper {
    let area:CGRect
    private let writingArea:CGRect
    private let columns:Int, rows:Int
    private let busy:[Int],light:[Int]

    init?(_ image:CGImage,in area:CGRect,writingArea:CGRect?=nil) {
        guard area.width>=32,area.height>=32 else {return nil}
        self.area=area
        self.writingArea=writingArea?.insetBy(dx:12,dy:12) ?? area
        let nx=min(280,Int(area.width/8)),ny=min(180,Int(area.height/8))
        columns=nx;rows=ny
        let w=nx*4,h=ny*4,stride=nx+1
        guard let context=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:w,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0),let data=context.data?.assumingMemoryBound(to:UInt8.self) else {return nil}
        context.interpolationQuality = .high;context.draw(image,in:CGRect(x:0,y:0,width:w,height:h))
        var occupied=Array(repeating:0,count:stride*(ny+1)),brightness=occupied
        for y in 0..<ny {
            for x in 0..<nx {
                var low=255,high=0
                for j in 0..<4 {
                    let start=(h-y*4-j-1)*w+x*4
                    for k in 0..<4 {let v=Int(data[start+k]);low=min(low,v);high=max(high,v)}
                }
                let i=(y+1)*stride+x+1
                occupied[i]=occupied[i-1]+occupied[i-stride]-occupied[i-stride-1]+(high-low>19 ? 1 : 0)
                brightness[i]=brightness[i-1]+brightness[i-stride]-brightness[i-stride-1]+(high+low)/2
            }
        }
        busy=occupied;light=brightness
    }

    func dark(around target:CGRect)->Bool? {
        let region=area.intersection(target.insetBy(dx:-5,dy:-6))
        guard !region.isEmpty else {return nil}
        let dx=area.width/CGFloat(columns),dy=area.height/CGFloat(rows),stride=columns+1
        let left=max(0,Int((region.minX-area.minX)/dx)),right=min(columns,Int(ceil((region.maxX-area.minX)/dx)))
        let bottom=max(0,Int((region.minY-area.minY)/dy)),top=min(rows,Int(ceil((region.maxY-area.minY)/dy)))
        let sum=light[top*stride+right]-light[top*stride+left]-light[bottom*stride+right]+light[bottom*stride+left]
        return sum<145*(right-left)*(top-bottom)
    }

    // A scroll event may belong to another pane or a page already at its boundary.
    // Compare only the local brightness/occupancy cells under the source and note.
    func matches(_ other:Paper,around regions:[CGRect])->Bool {
        guard area==other.area,columns==other.columns,rows==other.rows,!regions.isEmpty else {return false}
        let dx=area.width/CGFloat(columns),dy=area.height/CGFloat(rows),stride=columns+1
        for rect in regions {
            let region=area.intersection(rect.insetBy(dx:-4,dy:-4))
            guard !region.isEmpty else {return false}
            let left=max(0,Int((region.minX-area.minX)/dx)),right=min(columns,Int(ceil((region.maxX-area.minX)/dx)))
            let bottom=max(0,Int((region.minY-area.minY)/dy)),top=min(rows,Int(ceil((region.maxY-area.minY)/dy)))
            var changed=0,detail=0
            for y in bottom..<top {
                for x in left..<right {
                    let i=y*stride+x
                    func cell(_ grid:[Int])->Int {grid[i+stride+1]-grid[i+stride]-grid[i+1]+grid[i]}
                    let a=cell(busy),b=cell(other.busy)
                    detail+=max(a,b)
                    if a != b || abs(cell(light)-cell(other.light))>12 {changed+=1}
                }
            }
            if changed>max(1,detail/12) {return false}
        }
        return true
    }
    func blank(size:CGSize,near anchor:CGRect,avoiding obstacles:[CGRect])->(rect:CGRect,dark:Bool)? {
        let dx=area.width/CGFloat(columns),dy=area.height/CGFloat(rows)
        let w=Int(ceil(size.width/dx))+2,h=Int(ceil(size.height/dy))+2
        guard w<=columns,h<=rows else {return nil}
        let stride=columns+1
        var best:CGFloat = .infinity,placement:(CGRect,Bool)?
        for y in 0...(rows-h) {
            for x in 0...(columns-w) {
                let a=y*stride+x,b=a+h*stride
                func sum(_ data:[Int])->Int {data[b+w]-data[b]-data[a+w]+data[a]}
                guard sum(busy)==0 else {continue}
                let rect=CGRect(x:area.minX+CGFloat(x+1)*dx,y:area.minY+CGFloat(y+1)*dy,width:size.width,height:size.height)
                let distance=hypot(max(0,abs(rect.midX-anchor.midX)-(rect.width+anchor.width)/2),abs(rect.midY-anchor.midY))
                guard distance<best,writingArea.contains(rect),!obstacles.contains(where:{$0.intersects(rect)}) else {continue}
                best=distance;placement=(rect,sum(light)/(w*h)<145)
            }
        }
        return placement
    }

    /// Sample surrounding whitespace in memory only. No OCR, disk file or model payload.
    @MainActor static func nearby(_ scope:ReadingScope,on screen:NSScreen) async -> Paper? {
        guard #available(macOS 14.0,*),CGPreflightScreenCaptureAccess(),
              let id=screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? UInt32,
              let available=try? await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true),
              let display=available.displays.first(where:{$0.displayID==id}) else {return nil}
        let area=scope.area.insetBy(dx:-430,dy:-260).intersection(screen.visibleFrame.insetBy(dx:10,dy:10)).integral
        guard !area.isEmpty else {return nil}
        let ownWindows=available.windows.filter{$0.owningApplication?.processID==getpid()}
        let filter=SCContentFilter(display:display,excludingWindows:ownWindows)
        let config=SCStreamConfiguration();config.showsCursor=false
        config.sourceRect=CGRect(x:area.minX-screen.frame.minX,y:screen.frame.maxY-area.maxY,width:area.width,height:area.height)
        config.width=Int(area.width/2);config.height=Int(area.height/2)
        guard let image=try? await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config) else {return nil}
        return Paper(image,in:area)
    }
}

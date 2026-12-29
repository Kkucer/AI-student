// Run against a local Whyboard build: swift desktop/tests/ReadingScroll.swift [port]
import AppKit
import WebKit

let port = Int(CommandLine.arguments.dropFirst().first ?? "3188")!
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.userContentController.addUserScript(WKUserScript(source: #"""
    localStorage.setItem('whyboard:theme','light');
    const plan = {id:'scroll', title:'长讲义滚动测试', question:'长讲义滚动测试', source:'model', subject:'数学',
        steps:[], suggestions:[], links:[], answer:Array.from({length:60}, (_,i) =>
        `### 第 ${i+1} 步\n\n配方后得到下式。\n\n$$\n(x+1)^2=x^2+2x+1\n$$`).join('\n\n')};
    localStorage.setItem('whyboard:sessions:v1',JSON.stringify([{plan,sessionId:'scroll',lecture:true,completed:0,total:1,updated:Date.now()}]));
    const quote='$$\n(x+1)^2=x^2+2x+1\n$$';
    const passage={sectionId:'answer',quote,at:plan.answer.indexOf(quote,plan.answer.length/2)};
    localStorage.setItem('whyboard:concept:notes:v1:scroll',JSON.stringify({messages:[
        {id:'q',role:'user',passage,content:'为什么？'},
        {id:'a',role:'assistant',content:'展开乘积，合并同类项。\n\n'.repeat(50)}
    ]}));
"""#, injectionTime: .atDocumentStart, forMainFrameOnly: true))

let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 740), styleMask: [.titled], backing: .buffered, defer: false)
let view = WKWebView(frame: window.contentView!.bounds, configuration: config)
window.contentView!.addSubview(view)
window.center()
window.orderFront(nil)

final class ScrollCheck: NSObject, WKNavigationDelegate {
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        view.callAsyncJavaScript(#"""
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
            const find = selector => document.querySelector(selector);
            for(let n=0;n<120 && !find('[data-equation-start]');n++) await frame();
            const header=find('.wb-header'), bar=find('.wl-toolbar'), main=find('#main-content');
            if(!bar || !find('[data-equation-start]') || document.body.scrollHeight < innerHeight*5) throw Error('Long lecture unavailable');
            await document.fonts.ready;
            let writes=0, maxGap=0, failures=0;
            const observer=new MutationObserver(items => writes+=items.length);
            observer.observe(main,{attributes:true,attributeFilter:['style']});
            for (let i=0;i<80;i++) {
                if(i===40 || i===75) find('.wb-theme-control').click();
                window.scrollTo(0, 100+Math.round((.5-.5*Math.cos(i*.21))*(document.body.scrollHeight-innerHeight-200)));
                await frame();
                const h=header.getBoundingClientRect(), b=bar.getBoundingClientRect();
                maxGap=Math.max(maxGap,Math.abs(h.bottom-b.top));
                for(const x of [b.left+2,b.left+100,b.right-2]) {
                    if(!header.contains(document.elementFromPoint(x,h.bottom-1)) || !bar.contains(document.elementFromPoint(x,b.top+1))) failures++;
                }
            }
            observer.disconnect();
            const target=find(`[data-equation-start="${passage.at}"]`);
            target.scrollIntoView({block:'center'});
            target.click();
            await frame(); await frame();
            const collapse=find('.wi-collapse');
            if(!collapse || collapse.textContent.trim()!=='收起') throw Error('Missing collapse button');
            collapse.scrollIntoView({block:'center'});
            await frame();
            const next=find('.wi-host').nextElementSibling;
            const before=next.getBoundingClientRect().top;
            collapse.click();
            await frame(); await frame();
            const drift=Math.abs(next.getBoundingClientRect().top-before);
            if(find('.wi-host') || drift>2) throw Error('Collapse drift: '+drift);
            const summary={frames:80,writes,maxGap,failures,drift,tooltip:!!find('[data-equation-start][title]'),
                backdrop:getComputedStyle(bar).backdropFilter || getComputedStyle(bar).webkitBackdropFilter,
                toolbar:getComputedStyle(bar).backgroundColor,header:getComputedStyle(header).backgroundImage!=='none'};
            return JSON.stringify(summary);
        """#, arguments: [:], in: nil, in: .page) { result in
            guard case .success(let text as String) = result else { print(result); exit(1) }
            print(text)
            let stats = try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String:Any]
            let ok = stats["writes"] as? Int == 0 && stats["failures"] as? Int == 0 && stats["maxGap"] as? Double == 0 && stats["tooltip"] as? Bool == false && stats["header"] as? Bool == true && stats["backdrop"] as? String == "none"
            let shot = WKSnapshotConfiguration()
            shot.rect = CGRect(x:0, y:0, width:1180, height:240)
            view.takeSnapshot(with:shot) { image, _ in
                if let data=image?.tiffRepresentation {
                    try? NSBitmapImageRep(data:data)?.representation(using:.png,properties:[:])?.write(to:URL(fileURLWithPath:"desktop/build/scroll.png"))
                }
                exit(ok ? 0 : 1)
            }
        }
    }
}
let check = ScrollCheck()
view.navigationDelegate = check
view.load(URLRequest(url: URL(string:"http://127.0.0.1:\(port)/learn?session=scroll")!))
DispatchQueue.main.asyncAfter(deadline:.now()+25) { print("WebKit scroll test timed out"); exit(1) }
app.run()

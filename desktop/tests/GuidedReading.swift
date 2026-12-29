// swift desktop/tests/GuidedReading.swift [port] — isolated WebKit storage, no model calls.
import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.userContentController.addUserScript(WKUserScript(source: #"""
    const plan = {id:'test-flow',source:'model',title:'最速降线',question:'教我用变分法推导最速降线',steps:[],subject:'数学',links:[],suggestions:[],answer:'速率 $v=\\sqrt{2gy}$。'};
    const nodes = [
        {title:'分析速率',lead:plan.answer,prompt:'走过一小段弧长需要多少时间？',correct:'B',choices:[
            {label:'$ds$',reason:'这里只是弧长。'},{label:'$ds/v$',reason:'用弧长除以速率可得用时。'},{label:'$v$',reason:'这是速率。'}]},
        {title:'求总时间',lead:'把轨迹分成许多小段。',prompt:'如何求总时间？',correct:'A',choices:[
            {label:'积分',reason:'沿着曲线累加时间。'},{label:'求导',reason:'这给出变化率。'},{label:'取平均',reason:'需要求和。'}]}
    ];
    const flow = {name:'智能引导',current:'derivation',automatic:true,pages:[{kind:'derivation'},{kind:'nodes'}],nodes:{nodes}};
    localStorage.setItem('whyboard:sessions:v1',JSON.stringify([{sessionId:'wk',plan,flow,completed:0,total:1,updated:Date.now()}]));
"""#, injectionTime:.atDocumentStart, forMainFrameOnly:true))

let window = NSWindow(contentRect:NSRect(x:0,y:0,width:1200,height:780),styleMask:[.titled],backing:.buffered,defer:false)
let view = WKWebView(frame:window.contentView!.bounds,configuration:config)
window.contentView!.addSubview(view)
window.center()
window.orderFront(nil)

final class GuidedCheck: NSObject, WKNavigationDelegate {
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        view.callAsyncJavaScript(#"""
            const find = s=>document.querySelector(s);
            async function click(s) {
                for(let i=0; i<100 && !find(s); i++) await new Promise(resolve=>setTimeout(resolve,30));
                if(!find(s)) throw Error('Missing '+s+' '+document.body.innerText.slice(0,200));
                find(s).click();
            }
            await click('.wd-answer [data-equation-start]');
            await click('.wi-dismiss');
            if(find('.wd-findings')) throw Error('Findings next to reference');
            await click('.wf-nav button');
            await click('.wf-branch button:nth-child(2)');
            await click('.wf-nodes [data-number]');
            await click('.wi-dismiss');
            await click('.wf-branch button:first-child');
            await click('.wf-node-done');
            if(document.querySelectorAll('.cx-passage').length!==2 || find('.wf-outline,.wg-choices')) throw Error('Incomplete reading');
            return 'PASS WebKit: reference → formula inquiry → two choices → complete reading';
        """#,arguments:[:],in:nil,in:.page) { result in
            print(result)
            if case .success = result { exit(0) }
            exit(1)
        }
    }
}
let check = GuidedCheck()
view.navigationDelegate = check
let port = Int(CommandLine.arguments.dropFirst().first ?? "3188")!
view.load(URLRequest(url:URL(string:"http://127.0.0.1:\(port)/learn?session=wk")!))
DispatchQueue.main.asyncAfter(deadline:.now()+20) { print("Guided reading timed out"); exit(1) }
app.run()

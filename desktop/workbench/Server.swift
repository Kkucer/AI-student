import Foundation
import CFNetwork

final class Server {
    // Smoke runs use an isolated port and a non-persistent WebKit store.
    let origin = URL(string: CommandLine.arguments.contains("--smoke-test") ? "http://127.0.0.1:3199" : "http://127.0.0.1:3188")!
    private let process = Process()
    var processID: pid_t { process.processIdentifier }
    private let input = Pipe()
    private let output = Pipe()
    private var buffer = ""
    private(set) var ready = false
    private var stopping = false

    // Node doesn't inherit the macOS HTTPS proxy. Resolve each origin separately
    // so the system's exclusions also apply to the desktop service.
    private static func localProxy(for site: URL) -> String? {
        guard let settings = CFNetworkCopySystemProxySettings()?.takeRetainedValue(),
              let proxy = (CFNetworkCopyProxiesForURL(site as CFURL, settings).takeRetainedValue() as? [[String:Any]])?.first,
              proxy[kCFProxyTypeKey as String] as? String == kCFProxyTypeHTTPS as String,
              let host = proxy[kCFProxyHostNameKey as String] as? String,
              ["localhost", "127.0.0.1", "::1"].contains(host),
              let port = proxy[kCFProxyPortNumberKey as String] as? Int, (1...65535).contains(port) else { return nil }
        return "http://\(host == "::1" ? "[::1]" : host):\(port)"
    }

    func start(bundle: URL = Bundle.main.bundleURL, onReady: @escaping () -> Void, onError: @escaping (String) -> Void) {
        let bin = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS")
        process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Whyboard Service.app/Contents/MacOS/node")
        process.currentDirectoryURL = bundle.appendingPathComponent("Contents/Resources/server")
        process.arguments = ["desktop.cjs"]
        process.environment = [
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": NSHomeDirectory(), "TMPDIR": NSTemporaryDirectory(),
            "HOSTNAME": origin.host!, "PORT": String(origin.port!), "NEXT_TELEMETRY_DISABLED": "1",
            "WHYBOARD_DESKTOP_ID": Bundle.main.bundleIdentifier!,
            "WHYBOARD_DESKTOP_VISION": bin.appendingPathComponent("VisionOCR").path
        ]
        for (key, site) in [("WHYBOARD_STUDY_PROXY", "https://whyboard-api.3946156470.workers.dev"),
                            ("WHYBOARD_CHATGPT_AUTH_PROXY", "https://auth.openai.com"),
                            ("WHYBOARD_CHATGPT_API_PROXY", "https://api.openai.com")] {
            if let proxy = Self.localProxy(for: URL(string: site)!) { process.environment?[key] = proxy }
        }
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.standardError
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil }
            DispatchQueue.main.async {
                guard let self, !self.stopping else { return }
                if data.isEmpty {
                    self.ready = false
                    onError(self.buffer.contains("WHYBOARD_BUSY") ?
                        "本机端口 3188 正在使用。请关闭原来的 Whyboard 启动窗口或占用该端口的程序，再打开工作台。" :
                        "本机学习服务已停止。请重新打开 Whyboard。")
                    return
                }
                guard !self.ready else { return }
                self.buffer += String(decoding: data, as: UTF8.self)
                if self.buffer.contains("WHYBOARD_LISTENING") {
                    self.ready = true
                    onReady()
                }
            }
        }
        do { try process.run() } catch { stop(); onError(error.localizedDescription); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, !self.ready, !self.stopping else { return }
            self.stop()
            onError("启动超时，请重新打开 Whyboard。")
        }
    }

    func stop(then completion: (() -> Void)? = nil) {
        stopping = true
        output.fileHandleForReading.readabilityHandler = nil
        try? input.fileHandleForWriting.close()
        guard process.isRunning else { completion?(); return }
        process.terminate()
        if let completion {
            DispatchQueue.global().async { [process] in
                process.waitUntilExit()
                DispatchQueue.main.async { completion() }
            }
        }
    }
}

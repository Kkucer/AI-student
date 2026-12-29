import AppKit

// Installed only in the isolated test bundle, so the peer really is a different process.
@main struct ChannelClient {
    static func main() {
        let now = Date()
        let request: [String: Any] = ["pid":Int(getpid()), "date":now]
        precondition(ReaderChannel.pendingPermission(request, pid:getpid(), now:now))
        precondition(!ReaderChannel.pendingPermission(request, pid:getppid(), now:now))
        precondition(!ReaderChannel.pendingPermission(request, pid:getpid(), now:now.addingTimeInterval(601)))
        let suite = "app.whyboard.test.\(UUID().uuidString)"
        let prefs = UserDefaults(suiteName:suite)!
        defer { prefs.removePersistentDomain(forName:suite) }
        for (delay, granted, expected) in [(10.0,true,true),(10.0,false,false),(121.0,true,false)] {
            prefs.set(now,forKey:ReaderChannel.resumeKey)
            precondition(ReaderChannel.consumeResume(prefs,now:now.addingTimeInterval(delay)){granted} == expected)
            precondition(!ReaderChannel.consumeResume(prefs){true})
        }
        NSApplication.shared.setActivationPolicy(.accessory)
        let host = NSRunningApplication(processIdentifier: getppid())!
        let path = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("MacOS/Whyboard")
        let session = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
        precondition(!ReaderChannel.deliver(session, to: host, executable: Bundle.main.executableURL!))
        precondition(ReaderChannel.deliver(session, to: host, executable: path))
    }
}

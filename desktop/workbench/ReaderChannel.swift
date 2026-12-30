import AppKit

/// Authenticated local messages between the two apps in this installation.
/// Neither an Open URL event nor a browser page can supply a trusted endpoint.
final class ReaderChannel {
    // Geometry only. Never send a session token or document through notifications.
    static let requestVisibility=Notification.Name("app.whyboard.requestWorkspaceVisibility")
    static let visibility=Notification.Name("app.whyboard.workspaceVisibility")
    // A preference can only request a one-time reopen, never authorize capture.
    static let permissionRequest = "screenPermissionRequest"
    static let resumeKey = "resumeReaderAfterScreenAccess"
    static func pendingPermission(_ request: [String: Any]?, pid: pid_t, now: Date = Date()) -> Bool {
        guard let owner = request?["pid"] as? Int, owner == Int(pid),
              let date = request?["date"] as? Date else { return false }
        return (0..<600).contains(now.timeIntervalSince(date))
    }
    static func consumeResume(_ defaults: UserDefaults, now: Date = Date(), allowed: () -> Bool) -> Bool {
        guard let quit = defaults.object(forKey: resumeKey) as? Date else { return false }
        defaults.removeObject(forKey: resumeKey)
        return (0..<120).contains(now.timeIntervalSince(quit)) && allowed()
    }
    private var listener: DispatchSourceRead?

    private static func path(_ pid: pid_t) -> String {
        FileManager.default.temporaryDirectory.appendingPathComponent("whyboard-\(pid).sock").path
    }

    private static func address(_ path: String, _ body: (UnsafePointer<sockaddr>, socklen_t) -> Int32) -> Int32 {
        var addr = sockaddr_un()
        let bytes = Array(path.utf8) + [UInt8(0)]
        guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { return -1 }
        addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: bytes) }
        let size = socklen_t(addr.sun_len)
        return withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { body($0, size) } }
    }

    private static func verified(_ fd: Int32, executable: URL, pid: pid_t? = nil) -> Bool {
        var peer: pid_t = 0, size = socklen_t(MemoryLayout<pid_t>.size)
        var uid: uid_t = 0, gid: gid_t = 0
        guard getpeereid(fd, &uid, &gid) == 0, uid == geteuid(),
              getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &peer, &size) == 0, peer > 0,
              pid == nil || pid == peer,
              let app = NSRunningApplication(processIdentifier: peer),
              app.executableURL?.resolvingSymlinksInPath().path == executable.resolvingSymlinksInPath().path else { return false }
        return !app.isTerminated
    }

    enum Reply: UInt8 {
        case paired = 49, closing, busy, draft, reading, unavailable
    }
    func start(reader: URL, receive: @escaping (String) -> Void) -> Bool {
        listen(peer: reader) { fragment in
            guard fragment.wholeMatch(of: #/port=[0-9]{4,5}&token=[a-f0-9]{64}/#) != nil else { return .unavailable }
            receive(fragment)
            return .paired
        }
    }
    // The reader decides on its main thread and quits in the same turn. Neither
    // drafts nor document details cross the socket, even for a blocked update.
    func listenForUpdates(host: URL, check: @escaping (Bool) -> Reply) -> Bool {
        listen(peer: host) { command in
            switch command {
            case "update-idle": return check(true)
            case "update-confirmed": return check(false)
            default: return .unavailable
            }
        }
    }
    private func listen(peer: URL, handle: @escaping (String) -> Reply) -> Bool {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        let file = Self.path(getpid())
        unlink(file)
        guard Self.address(file, { bind(fd, $0, $1) }) == 0, chmod(file, 0o600) == 0,
              Darwin.listen(fd, 4) == 0, fcntl(fd, F_SETFL, O_NONBLOCK) == 0 else { close(fd); return false }
        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .main)
        source.setCancelHandler { close(fd); unlink(file) }
        source.setEventHandler {
            let client = accept(fd, nil, nil)
            guard client >= 0 else { return }
            guard Self.verified(client, executable: peer) else { close(client); return }
            DispatchQueue.global(qos: .userInitiated).async {
                var timeout = timeval(tv_sec: 2, tv_usec: 0)
                var enabled: Int32 = 1
                guard fcntl(client, F_SETFL, 0) == 0,
                      setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &enabled, socklen_t(MemoryLayout<Int32>.size)) == 0,
                      setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout.size(ofValue: timeout))) == 0 else { close(client); return }
                var buffer = [UInt8](repeating: 0, count: 100)
                let count = recv(client, &buffer, 100, MSG_WAITALL)
                guard count > 0, let message = String(bytes: buffer.prefix(count), encoding: .utf8) else { close(client); return }
                DispatchQueue.main.async {
                    defer { close(client) }
                    let result = handle(message)
                    var byte = result.rawValue
                    if send(client, &byte, 1, MSG_DONTWAIT) == 1, result == .closing { NSApp.terminate(nil) }
                }
            }
        }
        listener = source
        source.resume()
        return true
    }

    func stop() { listener?.cancel(); listener = nil }

    static func deliver(_ fragment: String, to host: NSRunningApplication, executable: URL) -> Bool {
        exchange(fragment, with: host, executable: executable) == .paired
    }
    static func requestExit(_ reader: NSRunningApplication, executable: URL, automatic: Bool) -> Reply {
        exchange(automatic ? "update-idle" : "update-confirmed", with: reader, executable: executable)
    }
    private static func exchange(_ fragment: String, with host: NSRunningApplication, executable: URL) -> Reply {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return .unavailable }
        defer { close(fd) }
        var enabled: Int32 = 1
        guard setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &enabled, socklen_t(MemoryLayout<Int32>.size)) == 0,
              address(path(host.processIdentifier), { connect(fd, $0, $1) }) == 0,
              verified(fd, executable: executable, pid: host.processIdentifier) else { return .unavailable }
        var timeout = timeval(tv_sec: 2, tv_usec: 0), ack: UInt8 = 0
        guard setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout.size(ofValue: timeout))) == 0,
              fragment.utf8CString.withUnsafeBytes({ send(fd, $0.baseAddress, $0.count - 1, 0) == $0.count - 1 }),
              shutdown(fd, SHUT_WR) == 0, recv(fd, &ack, 1, 0) == 1 else { return .unavailable }
        return Reply(rawValue: ack) ?? .unavailable
    }
}

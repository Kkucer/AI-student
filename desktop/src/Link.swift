import Foundation
import Network

typealias Object = [String:Any]
typealias Reply = (Any?,String?) -> Void

/// One authorized endpoint, one loopback connection. No replay queue or credential storage.
final class LocalLink {
    private var listener: NWListener?
    private var peer: NWConnection?
    private var pending = [String:Reply]()
    var hasPendingRequests: Bool { !pending.isEmpty }
    var changed: (Bool)->Void = { _ in }

    func disconnect() {
        listener?.cancel(); listener = nil
        peer?.cancel(); peer = nil
        let callbacks = pending.values
        pending.removeAll()
        for reply in callbacks { reply(nil,"连接已断开，请重新连接后手动重试。") }
        changed(false)
    }

    func begin(port: Int, ready: @escaping (URL?)->Void) throws {
        guard (1024...65535).contains(port) else { throw CocoaError(.validationMissingMandatoryProperty) }
        disconnect()
        let origin = "http://127.0.0.1:\(port)"
        let secret = (UUID().uuidString + UUID().uuidString).replacingOccurrences(of:"-",with:"").lowercased()
        let token = "whyboard-" + secret
        let options = NWProtocolWebSocket.Options()
        options.maximumMessageSize = 1_000_000
        options.autoReplyPing = true
        options.setClientRequestHandler(.main) { protocols, headers in
            let site = headers.first { $0.name.lowercased() == "origin" }?.value
            guard protocols == [token], site == origin else { return .init(status:.reject, subprotocol:nil) }
            return .init(status:.accept, subprotocol:token)
        }
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        parameters.defaultProtocolStack.applicationProtocols.insert(options, at:0)
        let server = try NWListener(using:parameters)
        listener = server
        server.stateUpdateHandler = { [weak self, weak server] state in
            guard let server, self?.listener === server else { return }
            switch state {
            case .ready:
                guard let socket = server.port else { ready(nil); return }
                ready(URL(string:"\(origin)/companion#port=\(socket.rawValue)&token=\(secret)"))
            case .failed: self?.disconnect(); ready(nil)
            default: break
            }
        }
        server.newConnectionHandler = { [weak self, weak server] connection in
            connection.stateUpdateHandler = { [weak self, weak connection, weak server] state in
                guard let self, let connection else { return }
                switch state {
                case .ready:
                    guard let server, self.listener === server, self.peer == nil else { connection.cancel(); return }
                    self.peer = connection
                    self.listener = nil; server.cancel()
                    self.receive(connection); self.changed(true)
                case .failed, .cancelled:
                    if self.peer === connection { self.disconnect() }
                default: break
                }
            }
            connection.start(queue:.main)
            DispatchQueue.main.asyncAfter(deadline:.now()+8) { [weak connection] in
                if connection?.state != .ready { connection?.cancel() }
            }
        }
        server.start(queue:.main)
        DispatchQueue.main.asyncAfter(deadline:.now()+120) { [weak self,weak server] in
            if let server, self?.listener === server { self?.disconnect() }
        }
    }

    private func receive(_ connection:NWConnection) {
        connection.receiveMessage { [weak self] data, context, _, error in
            guard let self, self.peer === connection else { return }
            let opcode = (context?.protocolMetadata(definition:NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata)?.opcode
            guard error == nil, opcode != .close, let data else { self.disconnect(); return }
            if let message = try? JSONSerialization.jsonObject(with:data) as? Object,
               let id = message["id"] as? String, let reply = self.pending.removeValue(forKey:id) {
                reply(message["value"],message["error"] as? String)
            }
            self.receive(connection)
        }
    }

    func send(_ payload:Object, reply:@escaping Reply) {
        guard let peer else { reply(nil,"请先连接 Whyboard，再按回车发送。"); return }
        let id = UUID().uuidString
        guard let data = try? JSONSerialization.data(withJSONObject:["id":id,"payload":payload],options:.withoutEscapingSlashes), data.count <= 1_000_000 else {
            reply(nil,"选择的内容过多，请分批操作。"); return
        }
        pending[id] = reply
        let context = NWConnection.ContentContext(identifier:id,metadata:[NWProtocolWebSocket.Metadata(opcode:.text)])
        peer.send(content:data,contentContext:context,isComplete:true,completion:.contentProcessed { [weak self] error in
            if error != nil { self?.pending.removeValue(forKey:id)?(nil,"连接失败，请重新连接。") }
        })
        let timeout:TimeInterval=payload["op"] as? String == "lesson" ? 205 : 70
        DispatchQueue.main.asyncAfter(deadline:.now()+timeout) { [weak self] in
            self?.pending.removeValue(forKey:id)?(nil,"请求超时，请检查 Whyboard 连接。")
        }
    }
}

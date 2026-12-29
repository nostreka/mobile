import ExpoModulesCore
import Foundation
import Network

private final class TcpConnectionEntry {
  let id: Int
  let connection: NWConnection
  var opened = false
  var finished = false
  var timeoutWork: DispatchWorkItem?

  init(id: Int, connection: NWConnection) {
    self.id = id
    self.connection = connection
  }
}

/// TCP client sockets backed by Apple's Network.framework. Reports iOS Local Network denial
/// immediately from NWPath.unsatisfiedReason instead of hanging until the handshake timeout.
public final class NostrekaDirectTcpModule: Module {
  private var entries: [Int: TcpConnectionEntry] = [:]
  private var nextId = 1
  private let lock = NSLock()
  private let queue = DispatchQueue(label: "org.nostreka.direct-tcp", qos: .userInitiated)

  public func definition() -> ModuleDefinition {
    Name("NostrekaDirectTcp")
    Events("open", "data", "close", "error")

    Function("connect") { (host: String, port: Int, timeoutMs: Int) -> Int in
      guard port >= 1, port <= 65535, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
        throw NSError(domain: "NostrekaDirectTcp", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid port."])
      }
      let params = NWParameters.tcp
      if let tcp = params.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options {
        tcp.noDelay = true
      }
      let connection = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: params)
      let entry = self.withLock { () -> TcpConnectionEntry in
        let id = self.nextId
        self.nextId += 1
        let item = TcpConnectionEntry(id: id, connection: connection)
        self.entries[id] = item
        return item
      }

      if timeoutMs > 0 {
        let work = DispatchWorkItem { [weak self] in
          self?.finish(entry, errorMessage: "Connection timeout.", localNetworkDenied: false)
        }
        self.withLock { entry.timeoutWork = work }
        self.queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs), execute: work)
      }

      connection.stateUpdateHandler = { [weak self] state in
        guard let self else { return }
        switch state {
        case .ready:
          let shouldOpen = self.withLock { () -> Bool in
            if entry.finished || entry.opened { return false }
            entry.opened = true
            entry.timeoutWork?.cancel()
            entry.timeoutWork = nil
            return true
          }
          if shouldOpen {
            self.sendEvent("open", ["id": entry.id])
            self.receiveNext(entry)
          }
        case .waiting(let error):
          let denied = connection.currentPath?.unsatisfiedReason == .localNetworkDenied
          if denied {
            self.finish(entry, errorMessage: "Local network access denied.", localNetworkDenied: true)
          } else if case .posix(let code) = error,
            code == .ECONNREFUSED || code == .ENETUNREACH || code == .EHOSTUNREACH
          {
            self.finish(entry, errorMessage: error.localizedDescription, localNetworkDenied: false)
          }
        case .failed(let error):
          let denied = connection.currentPath?.unsatisfiedReason == .localNetworkDenied
          self.finish(entry, errorMessage: error.localizedDescription, localNetworkDenied: denied)
        case .cancelled:
          self.finish(entry, errorMessage: nil, localNetworkDenied: false)
        default:
          break
        }
      }

      connection.start(queue: self.queue)
      return entry.id
    }

    Function("send") { (id: Int, bytes: Uint8Array) in
      guard let entry = self.entry(id) else { return }
      let data = Data(bytes: bytes.rawPointer, count: bytes.byteLength)
      entry.connection.send(content: data, completion: .contentProcessed { [weak self] error in
        if let error {
          self?.finish(entry, errorMessage: error.localizedDescription, localNetworkDenied: false)
        }
      })
    }

    Function("close") { (id: Int) in
      guard let entry = self.entry(id) else { return }
      self.finish(entry, errorMessage: nil, localNetworkDenied: false)
    }

    OnDestroy {
      let active = self.withLock { () -> [TcpConnectionEntry] in
        let all = Array(self.entries.values)
        self.entries.removeAll()
        return all
      }
      for entry in active {
        entry.timeoutWork?.cancel()
        entry.connection.cancel()
      }
    }
  }

  private func receiveNext(_ entry: TcpConnectionEntry) {
    entry.connection.receive(
      minimumIncompleteLength: 1,
      maximumLength: 65536
    ) { [weak self] content, _, isComplete, error in
      guard let self else { return }
      if let data = content, !data.isEmpty {
        self.sendEvent("data", ["id": entry.id, "data": data])
      }
      if let error {
        let denied = entry.connection.currentPath?.unsatisfiedReason == .localNetworkDenied
        self.finish(entry, errorMessage: error.localizedDescription, localNetworkDenied: denied)
        return
      }
      if isComplete {
        self.finish(entry, errorMessage: nil, localNetworkDenied: false)
        return
      }
      let stillActive = self.withLock { !entry.finished }
      if stillActive {
        self.receiveNext(entry)
      }
    }
  }

  private func finish(_ entry: TcpConnectionEntry, errorMessage: String?, localNetworkDenied: Bool) {
    let shouldEmit = withLock { () -> Bool in
      if entry.finished { return false }
      entry.finished = true
      entry.timeoutWork?.cancel()
      entry.timeoutWork = nil
      entries.removeValue(forKey: entry.id)
      return true
    }
    guard shouldEmit else { return }
    entry.connection.stateUpdateHandler = nil
    entry.connection.cancel()
    if let errorMessage {
      sendEvent("error", [
        "id": entry.id,
        "message": errorMessage,
        "localNetworkDenied": localNetworkDenied,
      ])
    }
    sendEvent("close", [
      "id": entry.id,
      "localNetworkDenied": localNetworkDenied,
    ])
  }

  private func entry(_ id: Int) -> TcpConnectionEntry? {
    withLock { entries[id] }
  }

  private func withLock<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }
}

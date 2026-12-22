import Foundation

/// Requests to the Connect server, on their own `URLSession`. iOS keeps using an HTTP/2 connection
/// that died without closing, even after a timeout or a cancel. Only a new session opens a new one.
final class ConnectRequests: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  private let lock = NSLock()
  private var session = URLSession(configuration: .ephemeral)

  func renew() {
    let previous = lock.withLock {
      defer { session = URLSession(configuration: .ephemeral) }
      return session
    }
    previous.invalidateAndCancel()
  }

  func post(_ url: URL, headers: [String: String], body: Data) async throws -> [String: Any] {
    var request = URLRequest(url: url, timeoutInterval: 35)
    request.httpMethod = "POST"
    request.httpBody = body
    request.httpShouldHandleCookies = false
    for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
    let (data, response) = try await lock.withLock { session }.data(for: request, delegate: self)
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    var fields: [String: String] = [:]
    for (name, value) in response.allHeaderFields { fields["\(name)"] = "\(value)" }
    return ["status": response.statusCode, "headers": fields, "body": data]
  }

  // The request carries the device's access token, so it never follows a redirect.
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest
  ) async -> URLRequest? {
    nil
  }
}

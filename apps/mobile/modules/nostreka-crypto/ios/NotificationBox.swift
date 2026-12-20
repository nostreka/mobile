import CryptoKit
import Foundation
import Security

private enum NotificationError: Error {
  case malformed
  case keychain(OSStatus)
}

private func isBase64URLByte(_ byte: UInt8) -> Bool {
  switch byte {
  case 45, 48...57, 65...90, 95, 97...122: return true
  default: return false
  }
}

private func encodeURL(_ data: Data) -> String {
  data.base64EncodedString()
    .replacingOccurrences(of: "+", with: "-")
    .replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}

private func decodeURL(_ value: String, length: ClosedRange<Int>) throws -> Data {
  guard length.contains(value.utf8.count), value.utf8.allSatisfy(isBase64URLByte) else {
    throw NotificationError.malformed
  }
  let base64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  let padding = String(repeating: "=", count: (4 - base64.utf8.count % 4) % 4)
  guard let data = Data(base64Encoded: base64 + padding), encodeURL(data) == value else {
    throw NotificationError.malformed
  }
  return data
}

enum NotificationKey {
  private static func query() throws -> [String: Any] {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "NotificationAccessGroup") as? String,
          !group.isEmpty else { throw NotificationError.malformed }
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccessGroup as String: group,
      kSecAttrService as String: "nostreka.notify.v1",
      kSecAttrAccount as String: "device",
    ]
  }

  static func read() throws -> P256.KeyAgreement.PrivateKey {
    var request = try query()
    request[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &result)
    guard status == errSecSuccess, let bytes = result as? Data else {
      throw NotificationError.keychain(status)
    }
    return try P256.KeyAgreement.PrivateKey(rawRepresentation: bytes)
  }

  static func publicKey() throws -> String {
    let key: P256.KeyAgreement.PrivateKey
    do {
      key = try read()
    } catch NotificationError.keychain(errSecItemNotFound) {
      var item = try query()
      let newKey = P256.KeyAgreement.PrivateKey()
      item[kSecValueData as String] = newKey.rawRepresentation
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      let status = SecItemAdd(item as CFDictionary, nil)
      guard status == errSecSuccess || status == errSecDuplicateItem else {
        throw NotificationError.keychain(status)
      }
      key = try read()
    }
    return encodeURL(key.publicKey.x963Representation)
  }

  static func remove() throws {
    let status = SecItemDelete(try query() as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw NotificationError.keychain(status)
    }
  }
}

struct NotificationMessage: Decodable {
  let kind: String
  let title: String
  let body: String
  let sender: String?
  let environmentId: String
  let threadId: String
  let requestId: String?

  private struct Box: Decodable {
    let v: Int
    let epk: String
    let iv: String
    let ct: String
  }

  static func open(_ payload: [AnyHashable: Any]) throws -> Self {
    guard let box = payload["box"] as? String, let eventId = payload["eventId"] as? String else {
      throw NotificationError.malformed
    }
    return try open(box, eventId: eventId, key: NotificationKey.read())
  }

  static func open(_ value: String, eventId: String, key: P256.KeyAgreement.PrivateKey) throws -> Self {
    guard (1...64).contains(eventId.utf8.count),
          eventId.utf8.allSatisfy({ isBase64URLByte($0) || $0 == 46 || $0 == 126 }) else {
      throw NotificationError.malformed
    }
    let encoded = try decodeURL(value, length: 1...3584)
    let box = try JSONDecoder().decode(Box.self, from: encoded)
    guard box.v == 1 else { throw NotificationError.malformed }
    let epk = try decodeURL(box.epk, length: 87...87)
    guard epk.first == 4 else { throw NotificationError.malformed }
    let iv = try decodeURL(box.iv, length: 16...16)
    // Sources seal up to 1898 plaintext bytes (the most a 3584-character box holds) plus a 16-byte GCM tag.
    let ciphertext = try decodeURL(box.ct, length: 22...2552)
    let peer = try P256.KeyAgreement.PublicKey(x963Representation: epk)
    let secret = try key.sharedSecretFromKeyAgreement(with: peer)
    let symmetric = secret.hkdfDerivedSymmetricKey(
      using: SHA256.self, salt: Data(), sharedInfo: Data("nostreka-notify-v1".utf8), outputByteCount: 32
    )
    let sealed = try AES.GCM.SealedBox(combined: iv + ciphertext)
    let data = try AES.GCM.open(sealed, using: symmetric, authenticating: Data(eventId.utf8))
    return try JSONDecoder().decode(Self.self, from: data)
  }
}

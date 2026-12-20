import CryptoKit
import Foundation
import Security

private enum NotificationError: Error {
  case malformed
  case keychain(OSStatus)
}

private func decodeURL(_ value: String) throws -> Data {
  let base64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  let padding = String(repeating: "=", count: (4 - base64.utf8.count % 4) % 4)
  guard let data = Data(base64Encoded: base64 + padding) else { throw NotificationError.malformed }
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
    return key.publicKey.x963Representation.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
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

  static func open(_ payload: [AnyHashable: Any], identifier: String) throws -> Self {
    guard let box = payload["box"] else { throw NotificationError.malformed }
    return try open(box, eventId: payload["eventId"] as? String ?? identifier, key: NotificationKey.read())
  }

  static func open(_ value: Any, eventId: String, key: P256.KeyAgreement.PrivateKey) throws -> Self {
    let encoded: Data
    if let object = value as? [String: Any] {
      encoded = try JSONSerialization.data(withJSONObject: object)
    } else if let string = value as? String {
      encoded = try decodeURL(string)
    } else {
      throw NotificationError.malformed
    }
    let box = try JSONDecoder().decode(Box.self, from: encoded)
    let iv = try decodeURL(box.iv)
    guard box.v == 1, iv.count == 12, !eventId.isEmpty else { throw NotificationError.malformed }
    let peer = try P256.KeyAgreement.PublicKey(x963Representation: decodeURL(box.epk))
    let secret = try key.sharedSecretFromKeyAgreement(with: peer)
    let symmetric = secret.hkdfDerivedSymmetricKey(
      using: SHA256.self, salt: Data(), sharedInfo: Data("nostreka-notify-v1".utf8), outputByteCount: 32
    )
    let sealed = try AES.GCM.SealedBox(combined: iv + decodeURL(box.ct))
    let data = try AES.GCM.open(sealed, using: symmetric, authenticating: Data(eventId.utf8))
    return try JSONDecoder().decode(Self.self, from: data)
  }
}

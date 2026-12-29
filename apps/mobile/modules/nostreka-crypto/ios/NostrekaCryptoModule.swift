import CommonCrypto
import CryptoKit
import ExpoModulesCore
import Foundation
import Security

private enum NostrekaCryptoError: Error, LocalizedError {
  case invalidLength
  case invalidCiphertext
  case randomGenerationFailed(OSStatus)
  case pbkdf2Failed(Int32)

  var errorDescription: String? {
    switch self {
    case .invalidLength:
      return "Invalid key or output length."
    case .invalidCiphertext:
      return "Invalid AES-GCM ciphertext."
    case .randomGenerationFailed(let status):
      return "SecRandomCopyBytes failed with status \(status)."
    case .pbkdf2Failed(let status):
      return "CCKeyDerivationPBKDF failed with status \(status)."
    }
  }
}

public final class NostrekaCryptoModule: Module {
  private let connect = ConnectRequests()

  public func definition() -> ModuleDefinition {
    Name("NostrekaCrypto")

    AsyncFunction("connectRequest") {
      (url: URL, headers: [String: String], body: Data) async throws -> [String: Any] in
      try await self.connect.post(url, headers: headers, body: body)
    }
    Function("renewConnectSession") { self.connect.renew() }

    AsyncFunction("notificationPublicKey") { try NotificationKey.publicKey() }
    AsyncFunction("removeNotificationKey") { try NotificationKey.remove() }
    AsyncFunction("notificationTarget") { (payload: [String: Any]) -> [String: String] in
      let message = try NotificationMessage.open(payload)
      var target = ["environmentId": message.environmentId, "threadId": message.threadId, "kind": message.kind]
      target["requestId"] = message.requestId
      return target
    }

    Function("getRandomBytes") { (length: Int) -> Data in
      guard length >= 0 else { throw NostrekaCryptoError.invalidLength }
      if length == 0 { return Data() }
      var bytes = Data(count: length)
      let status = bytes.withUnsafeMutableBytes { buffer -> OSStatus in
        guard let base = buffer.baseAddress else { return errSecParam }
        return SecRandomCopyBytes(kSecRandomDefault, length, base)
      }
      guard status == errSecSuccess else {
        throw NostrekaCryptoError.randomGenerationFailed(status)
      }
      return bytes
    }

    AsyncFunction("sha256") { (data: Data) -> Data in
      Data(SHA256.hash(data: data))
    }

    AsyncFunction("hmacSha256") { (key: Data, data: Data) -> Data in
      let code = HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key))
      return Data(code)
    }

    AsyncFunction("pbkdf2Sha256") { (password: Data, salt: Data, iterations: Int, keyLength: Int, promise: Promise) in
      guard iterations > 0, keyLength > 0, iterations <= Int(UInt32.max) else {
        promise.reject(NostrekaCryptoError.invalidLength)
        return
      }
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          let derived = try Self.derivePbkdf2Sha256(
            password: password,
            salt: salt,
            iterations: UInt32(iterations),
            keyLength: keyLength
          )
          promise.resolve(derived)
        } catch {
          promise.reject(error)
        }
      }
    }

    AsyncFunction("hkdfSha256") { (ikm: Data, salt: Data, info: Data, keyLength: Int) -> Data in
      guard keyLength > 0 else { throw NostrekaCryptoError.invalidLength }
      let derived = HKDF<SHA256>.deriveKey(
        inputKeyMaterial: SymmetricKey(data: ikm),
        salt: salt,
        info: info,
        outputByteCount: keyLength
      )
      return derived.withUnsafeBytes { Data($0) }
    }

    AsyncFunction("aesGcmEncrypt") { (key: Data, iv: Data, plaintext: Data, aad: Data?) -> Data in
      let nonce = try AES.GCM.Nonce(data: iv)
      let symmetricKey = SymmetricKey(data: key)
      let sealed = try AES.GCM.seal(
        plaintext,
        using: symmetricKey,
        nonce: nonce,
        authenticating: aad ?? Data()
      )
      return sealed.ciphertext + sealed.tag
    }

    AsyncFunction("aesGcmDecrypt") { (key: Data, iv: Data, ciphertextWithTag: Data, aad: Data?) -> Data in
      guard ciphertextWithTag.count >= 16 else { throw NostrekaCryptoError.invalidCiphertext }
      let nonce = try AES.GCM.Nonce(data: iv)
      let symmetricKey = SymmetricKey(data: key)
      let ciphertextLength = ciphertextWithTag.count - 16
      let box = try AES.GCM.SealedBox(
        nonce: nonce,
        ciphertext: ciphertextWithTag.prefix(ciphertextLength),
        tag: ciphertextWithTag.suffix(16)
      )
      return try AES.GCM.open(box, using: symmetricKey, authenticating: aad ?? Data())
    }

    AsyncFunction("ecdhGenerateKeyPair") { () -> [String: Data] in
      let privateKey = P256.KeyAgreement.PrivateKey()
      return [
        "publicKey": privateKey.publicKey.x963Representation,
        "privateKeyPkcs8": privateKey.derRepresentation,
      ]
    }

    AsyncFunction("ecdhDeriveBits") { (privateKeyPkcs8: Data, publicKeyRaw: Data, bitLength: Int) -> Data in
      guard bitLength > 0, bitLength.isMultiple(of: 8) else {
        throw NostrekaCryptoError.invalidLength
      }
      let privateKey = try P256.KeyAgreement.PrivateKey(derRepresentation: privateKeyPkcs8)
      let publicKey = try P256.KeyAgreement.PublicKey(x963Representation: publicKeyRaw)
      let shared = try privateKey.sharedSecretFromKeyAgreement(with: publicKey)
      let raw = shared.withUnsafeBytes { Data($0) }
      let byteLength = bitLength / 8
      guard byteLength <= raw.count else { throw NostrekaCryptoError.invalidLength }
      return raw.prefix(byteLength)
    }

    AsyncFunction("ecdsaSignSha256") { (privateKeyPkcs8: Data, data: Data) -> Data in
      try P256.Signing.PrivateKey(derRepresentation: privateKeyPkcs8).signature(for: data).rawRepresentation
    }
  }

  private static func derivePbkdf2Sha256(
    password: Data,
    salt: Data,
    iterations: UInt32,
    keyLength: Int
  ) throws -> Data {
    var derived = Data(count: keyLength)
    var emptyByte: UInt8 = 0
    let status: Int32 = password.withUnsafeBytes { passwordBytes in
      salt.withUnsafeBytes { saltBytes in
        derived.withUnsafeMutableBytes { outBytes in
          guard let outPtr = outBytes.bindMemory(to: UInt8.self).baseAddress else {
            return Int32(kCCParamError)
          }
          let passwordPtr = passwordBytes.bindMemory(to: Int8.self).baseAddress
          let saltPtr = saltBytes.bindMemory(to: UInt8.self).baseAddress
          return withUnsafePointer(to: &emptyByte) { fallbackByte in
            let fallbackChar = UnsafeRawPointer(fallbackByte).assumingMemoryBound(to: Int8.self)
            return CCKeyDerivationPBKDF(
              CCPBKDFAlgorithm(kCCPBKDF2),
              passwordPtr ?? fallbackChar,
              password.count,
              saltPtr ?? fallbackByte,
              salt.count,
              CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
              iterations,
              outPtr,
              keyLength
            )
          }
        }
      }
    }
    guard status == kCCSuccess else {
      throw NostrekaCryptoError.pbkdf2Failed(status)
    }
    return derived
  }
}

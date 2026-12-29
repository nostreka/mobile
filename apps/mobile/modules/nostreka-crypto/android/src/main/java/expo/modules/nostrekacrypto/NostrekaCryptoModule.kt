package expo.modules.nostrekacrypto

import android.os.Build
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class NostrekaCryptoModule : Module() {
  private val secureRandom = SecureRandom()

  private val p256Params: ECParameterSpec by lazy {
    val generator = KeyPairGenerator.getInstance("EC")
    generator.initialize(ECGenParameterSpec("secp256r1"))
    (generator.generateKeyPair().public as ECPublicKey).params
  }

  override fun definition() = ModuleDefinition {
    Name("NostrekaCrypto")

    Function("getRandomBytes") { length: Int ->
      require(length >= 0) { "Invalid random byte length." }
      ByteArray(length).also { if (length > 0) secureRandom.nextBytes(it) }
    }

    AsyncFunction("sha256").Coroutine { data: ByteArray ->
      withContext(Dispatchers.Default) {
        MessageDigest.getInstance("SHA-256").digest(data)
      }
    }

    AsyncFunction("hmacSha256").Coroutine { key: ByteArray, data: ByteArray ->
      withContext(Dispatchers.Default) {
        val mac = Mac.getInstance("HmacSHA256")
        val keyBytes = if (key.isEmpty()) ByteArray(1) else key
        mac.init(SecretKeySpec(keyBytes, "HmacSHA256"))
        mac.doFinal(data)
      }
    }

    AsyncFunction("pbkdf2Sha256").Coroutine { password: ByteArray, salt: ByteArray, iterations: Int, keyLength: Int ->
      require(iterations > 0 && keyLength > 0) { "Invalid PBKDF2 parameters." }
      withContext(Dispatchers.Default) {
        derivePbkdf2Sha256(password, salt, iterations, keyLength)
      }
    }

    AsyncFunction("hkdfSha256").Coroutine { ikm: ByteArray, salt: ByteArray, info: ByteArray, keyLength: Int ->
      require(keyLength > 0 && keyLength <= 255 * 32) { "Invalid HKDF output length." }
      withContext(Dispatchers.Default) {
        deriveHkdfSha256(ikm, salt, info, keyLength)
      }
    }

    AsyncFunction("aesGcmEncrypt").Coroutine { key: ByteArray, iv: ByteArray, plaintext: ByteArray, aad: ByteArray? ->
      withContext(Dispatchers.Default) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        if (aad != null && aad.isNotEmpty()) cipher.updateAAD(aad)
        cipher.doFinal(plaintext)
      }
    }

    AsyncFunction("aesGcmDecrypt").Coroutine { key: ByteArray, iv: ByteArray, ciphertext: ByteArray, aad: ByteArray? ->
      require(ciphertext.size >= 16) { "Invalid AES-GCM ciphertext." }
      withContext(Dispatchers.Default) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        if (aad != null && aad.isNotEmpty()) cipher.updateAAD(aad)
        cipher.doFinal(ciphertext)
      }
    }

    AsyncFunction("ecdhGenerateKeyPair").Coroutine { ->
      withContext(Dispatchers.Default) {
        val generator = KeyPairGenerator.getInstance("EC")
        generator.initialize(ECGenParameterSpec("secp256r1"))
        val pair = generator.generateKeyPair()
        val point = (pair.public as ECPublicKey).w
        val rawPublic = byteArrayOf(0x04) + toFixed32(point.affineX) + toFixed32(point.affineY)
        mapOf(
          "publicKey" to rawPublic,
          "privateKeyPkcs8" to pair.private.encoded,
        )
      }
    }

    AsyncFunction("ecdhDeriveBits").Coroutine { privateKeyPkcs8: ByteArray, publicKeyRaw: ByteArray, bitLength: Int ->
      require(bitLength > 0 && bitLength % 8 == 0) { "Invalid ECDH bit length." }
      require(publicKeyRaw.size == 65 && publicKeyRaw[0] == 0x04.toByte()) {
        "Expected 65-byte uncompressed P-256 public key."
      }
      withContext(Dispatchers.Default) {
        val factory = KeyFactory.getInstance("EC")
        val privateKey = factory.generatePrivate(PKCS8EncodedKeySpec(privateKeyPkcs8))
        val x = BigInteger(1, publicKeyRaw.copyOfRange(1, 33))
        val y = BigInteger(1, publicKeyRaw.copyOfRange(33, 65))
        val publicKey = factory.generatePublic(ECPublicKeySpec(ECPoint(x, y), p256Params))
        val agreement = KeyAgreement.getInstance("ECDH")
        agreement.init(privateKey)
        agreement.doPhase(publicKey, true)
        val secret = agreement.generateSecret()
        val padded = if (secret.size < 32) ByteArray(32 - secret.size) + secret else secret
        val byteLength = bitLength / 8
        require(byteLength <= padded.size) { "Requested bit length exceeds shared secret." }
        padded.copyOf(byteLength)
      }
    }

    AsyncFunction("ecdsaSignSha256").Coroutine { privateKeyPkcs8: ByteArray, data: ByteArray ->
      withContext(Dispatchers.Default) {
        val signer = Signature.getInstance("SHA256withECDSA")
        signer.initSign(KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(privateKeyPkcs8)))
        signer.update(data)
        rawP256Signature(signer.sign())
      }
    }
  }

  /** Java signs as DER `SEQUENCE { INTEGER r, INTEGER s }`, always under 128 bytes for P-256. WebCrypto uses r || s. */
  private fun rawP256Signature(der: ByteArray): ByteArray {
    val sAt = 4 + der[3]
    val r = BigInteger(der.copyOfRange(4, sAt))
    val s = BigInteger(der.copyOfRange(sAt + 2, sAt + 2 + der[sAt + 1]))
    return toFixed32(r) + toFixed32(s)
  }

  private fun derivePbkdf2Sha256(
    password: ByteArray,
    salt: ByteArray,
    iterations: Int,
    keyLength: Int,
  ): ByteArray {
    val utf8Chars = decodeStrictUtf8OrNull(password)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && utf8Chars != null) {
      val spec = PBEKeySpec(utf8Chars, salt, iterations, keyLength * 8)
      return try {
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
      } finally {
        spec.clearPassword()
        utf8Chars.fill('\u0000')
      }
    }
    return derivePbkdf2Sha256Mac(password, salt, iterations, keyLength)
  }

  private fun derivePbkdf2Sha256Mac(
    password: ByteArray,
    salt: ByteArray,
    iterations: Int,
    keyLength: Int,
  ): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    val keyBytes = if (password.isEmpty()) ByteArray(1) else password
    mac.init(SecretKeySpec(keyBytes, "HmacSHA256"))
    val blocks = (keyLength + 31) / 32
    val output = ByteArray(blocks * 32)
    val intBuf = ByteArray(4)
    for (block in 1..blocks) {
      intBuf[0] = (block ushr 24).toByte()
      intBuf[1] = (block ushr 16).toByte()
      intBuf[2] = (block ushr 8).toByte()
      intBuf[3] = block.toByte()
      mac.update(salt)
      mac.update(intBuf)
      var u = mac.doFinal()
      val t = u.copyOf()
      for (i in 1 until iterations) {
        u = mac.doFinal(u)
        for (j in t.indices) t[j] = (t[j].toInt() xor u[j].toInt()).toByte()
      }
      t.copyInto(output, (block - 1) * 32)
    }
    return output.copyOf(keyLength)
  }

  private fun deriveHkdfSha256(
    ikm: ByteArray,
    salt: ByteArray,
    info: ByteArray,
    keyLength: Int,
  ): ByteArray {
    val effectiveSalt = if (salt.isEmpty()) ByteArray(32) else salt
    val extractMac = Mac.getInstance("HmacSHA256")
    extractMac.init(SecretKeySpec(effectiveSalt, "HmacSHA256"))
    val prk = extractMac.doFinal(ikm)
    val expandMac = Mac.getInstance("HmacSHA256")
    expandMac.init(SecretKeySpec(prk, "HmacSHA256"))
    val blocks = (keyLength + 31) / 32
    val output = ByteArray(keyLength)
    var previous = ByteArray(0)
    var offset = 0
    for (counter in 1..blocks) {
      expandMac.update(previous)
      expandMac.update(info)
      expandMac.update(counter.toByte())
      previous = expandMac.doFinal()
      val copyLen = minOf(previous.size, keyLength - offset)
      previous.copyInto(output, offset, 0, copyLen)
      offset += copyLen
    }
    return output
  }

  private fun decodeStrictUtf8OrNull(bytes: ByteArray): CharArray? {
    return try {
      val decoder = Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
      val decoded = decoder.decode(ByteBuffer.wrap(bytes))
      CharArray(decoded.remaining()).also { decoded.get(it) }
    } catch (_: CharacterCodingException) {
      null
    }
  }

  private fun toFixed32(value: BigInteger): ByteArray {
    val bytes = value.toByteArray()
    return when {
      bytes.size > 32 -> bytes.copyOfRange(bytes.size - 32, bytes.size)
      bytes.size == 32 -> bytes
      else -> ByteArray(32 - bytes.size) + bytes
    }
  }
}

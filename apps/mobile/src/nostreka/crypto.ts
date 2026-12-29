// Hermes WebCrypto & minimal runtime shims for Nostreka Connect.
// Backed by the local NostrekaCrypto native Expo module (CryptoKit/CommonCrypto on iOS,
// javax.crypto/java.security on Android) so 1M-iteration PBKDF2 runs off the JS thread.

export interface NativeCryptoBackend {
  getRandomBytes?(length: number): Uint8Array;
  sha256(data: Uint8Array): Promise<Uint8Array>;
  hmacSha256?(key: Uint8Array, data: Uint8Array): Promise<Uint8Array>;
  pbkdf2Sha256(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength: number,
  ): Promise<Uint8Array>;
  hkdfSha256(
    ikm: Uint8Array,
    salt: Uint8Array,
    info: Uint8Array,
    keyLength: number,
  ): Promise<Uint8Array>;
  aesGcmEncrypt(
    key: Uint8Array,
    iv: Uint8Array,
    plaintext: Uint8Array,
    aad: Uint8Array | null,
  ): Promise<Uint8Array>;
  aesGcmDecrypt(
    key: Uint8Array,
    iv: Uint8Array,
    ciphertextWithTag: Uint8Array,
    aad: Uint8Array | null,
  ): Promise<Uint8Array>;
  ecdhGenerateKeyPair(): Promise<{
    readonly publicKey: Uint8Array;
    readonly privateKeyPkcs8: Uint8Array;
  }>;
  ecdhDeriveBits(
    privateKeyPkcs8: Uint8Array,
    publicKeyRaw: Uint8Array,
    bitLength: number,
  ): Promise<Uint8Array>;
  /** ECDSA over P-256, as r followed by s. */
  ecdsaSignSha256(privateKeyPkcs8: Uint8Array, data: Uint8Array): Promise<Uint8Array>;
}

const KEY_DATA_SYMBOL = Symbol("nostrekaCryptoKeyBytes");

type NativeCryptoKey = CryptoKey & {
  readonly [KEY_DATA_SYMBOL]: Uint8Array;
};

function toUint8ArrayCopy(input: BufferSource): Uint8Array {
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input.slice(0));
  }
  if (ArrayBuffer.isView(input)) {
    const view = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return view.slice();
  }
  throw new TypeError("Expected an ArrayBuffer or ArrayBufferView.");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function algorithmName(algorithm: AlgorithmIdentifier): string {
  const name = typeof algorithm === "string" ? algorithm : algorithm?.name;
  if (typeof name !== "string" || name.length === 0) {
    throw new TypeError("Invalid crypto algorithm.");
  }
  return name.toUpperCase();
}

function assertSha256Hash(hash: HashAlgorithmIdentifier): void {
  if (algorithmName(hash) !== "SHA-256") {
    throw new Error(`Unsupported hash algorithm: ${algorithmName(hash)}`);
  }
}

function makeKey(
  type: KeyType,
  algorithm: KeyAlgorithm,
  extractable: boolean,
  usages: ReadonlyArray<KeyUsage>,
  bytes: Uint8Array,
): NativeCryptoKey {
  const key = {
    type,
    extractable,
    algorithm,
    usages: [...usages],
    [KEY_DATA_SYMBOL]: bytes.slice(),
  } as NativeCryptoKey;
  return Object.freeze(key);
}

function readKeyBytes(key: CryptoKey, expectedAlg: string, expectedUsage?: KeyUsage): Uint8Array {
  const candidate = key as Partial<NativeCryptoKey> | null | undefined;
  const bytes = candidate?.[KEY_DATA_SYMBOL];
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("Invalid CryptoKey.");
  }
  if (candidate?.algorithm?.name.toUpperCase() !== expectedAlg) {
    throw new Error(`CryptoKey algorithm mismatch: expected ${expectedAlg}.`);
  }
  if (expectedUsage !== undefined && !candidate.usages?.includes(expectedUsage)) {
    throw new Error(`CryptoKey does not permit usage "${expectedUsage}".`);
  }
  return bytes;
}

export function createNativeSubtleCrypto(backend: NativeCryptoBackend): SubtleCrypto {
  const subtle = {
    async digest(algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> {
      assertSha256Hash(algorithm);
      const result = await backend.sha256(toUint8ArrayCopy(data));
      return toArrayBuffer(result);
    },

    async importKey(
      format: KeyFormat,
      keyData: BufferSource | JsonWebKey,
      algorithm: AlgorithmIdentifier,
      extractable: boolean,
      keyUsages: ReadonlyArray<KeyUsage>,
    ): Promise<CryptoKey> {
      if (format === "jwk") {
        throw new Error("JWK importKey is not supported by Nostreka native crypto.");
      }
      const bytes = toUint8ArrayCopy(keyData as BufferSource);
      const name = algorithmName(algorithm);

      if (name === "AES-GCM") {
        if (format !== "raw") throw new Error("AES-GCM importKey requires raw format.");
        if (![16, 24, 32].includes(bytes.byteLength)) {
          throw new Error("AES-GCM key must be 128, 192, or 256 bits.");
        }
        return makeKey(
          "secret",
          { name: "AES-GCM", length: bytes.byteLength * 8 } as AesKeyAlgorithm,
          extractable,
          keyUsages,
          bytes,
        );
      }

      if (name === "HKDF" || name === "PBKDF2") {
        if (format !== "raw") throw new Error(`${name} importKey requires raw format.`);
        if (extractable) throw new Error(`${name} base keys cannot be extractable.`);
        return makeKey("secret", { name }, false, keyUsages, bytes);
      }

      if (name === "ECDH") {
        const namedCurve =
          typeof algorithm === "object" && "namedCurve" in algorithm
            ? String((algorithm as EcKeyImportParams).namedCurve)
            : "";
        if (namedCurve !== "P-256") {
          throw new Error(`Unsupported ECDH curve: ${namedCurve}`);
        }
        const keyAlgorithm: EcKeyAlgorithm = { name: "ECDH", namedCurve: "P-256" };
        if (format === "raw") {
          if (bytes.byteLength !== 65 || bytes[0] !== 0x04) {
            throw new Error("Expected 65-byte uncompressed P-256 public key.");
          }
          return makeKey("public", keyAlgorithm, extractable, keyUsages, bytes);
        }
        if (format === "pkcs8") {
          if (bytes.byteLength === 0) {
            throw new Error("Empty PKCS#8 private key.");
          }
          return makeKey("private", keyAlgorithm, extractable, keyUsages, bytes);
        }
        throw new Error(`Unsupported ECDH importKey format: ${format}`);
      }

      if (name === "ECDSA") {
        const { namedCurve } = algorithm as EcKeyImportParams;
        if (format !== "pkcs8" || namedCurve !== "P-256") {
          throw new Error("ECDSA importKey requires a P-256 key in pkcs8 format.");
        }
        const keyAlgorithm: EcKeyAlgorithm = { name, namedCurve };
        return makeKey("private", keyAlgorithm, extractable, keyUsages, bytes);
      }

      if (name === "HMAC") {
        if (format !== "raw") throw new Error("HMAC importKey requires raw format.");
        const hash = (algorithm as HmacImportParams).hash;
        assertSha256Hash(hash);
        const keyAlgorithm: HmacKeyAlgorithm = {
          name: "HMAC",
          hash: { name: "SHA-256" },
          length: bytes.byteLength * 8,
        };
        return makeKey("secret", keyAlgorithm, extractable, keyUsages, bytes);
      }

      throw new Error(`Unsupported importKey algorithm: ${name}`);
    },

    async exportKey(format: KeyFormat, key: CryptoKey): Promise<ArrayBuffer> {
      if (!key.extractable) {
        throw new Error("CryptoKey is not extractable.");
      }
      const bytes = (key as Partial<NativeCryptoKey>)[KEY_DATA_SYMBOL];
      if (!(bytes instanceof Uint8Array)) {
        throw new TypeError("Invalid CryptoKey.");
      }
      const name = key.algorithm.name.toUpperCase();
      if (format === "raw" && (name === "AES-GCM" || (name === "ECDH" && key.type === "public"))) {
        return toArrayBuffer(bytes);
      }
      if (format === "pkcs8" && name === "ECDH" && key.type === "private") {
        return toArrayBuffer(bytes);
      }
      throw new Error(`Unsupported exportKey format "${format}" for ${name} (${key.type}).`);
    },

    async generateKey(
      algorithm: AlgorithmIdentifier,
      extractable: boolean,
      keyUsages: ReadonlyArray<KeyUsage>,
    ): Promise<CryptoKeyPair> {
      const name = algorithmName(algorithm);
      const namedCurve =
        typeof algorithm === "object" && "namedCurve" in algorithm
          ? String((algorithm as EcKeyGenParams).namedCurve)
          : "";
      if (name !== "ECDH" || namedCurve !== "P-256") {
        throw new Error(`Unsupported generateKey algorithm: ${name} (${namedCurve})`);
      }
      const pair = await backend.ecdhGenerateKeyPair();
      const keyAlgorithm: EcKeyAlgorithm = { name: "ECDH", namedCurve: "P-256" };
      return {
        publicKey: makeKey("public", keyAlgorithm, true, [], pair.publicKey),
        privateKey: makeKey("private", keyAlgorithm, extractable, keyUsages, pair.privateKeyPkcs8),
      };
    },

    async deriveBits(
      algorithm: AlgorithmIdentifier,
      baseKey: CryptoKey,
      length: number,
    ): Promise<ArrayBuffer> {
      const name = algorithmName(algorithm);
      if (name === "HKDF") {
        if (length <= 0 || length % 8 !== 0) {
          throw new Error(`Unsupported HKDF deriveBits length: ${String(length)}`);
        }
        const params = algorithm as HkdfParams;
        assertSha256Hash(params.hash);
        const ikm = readKeyBytes(baseKey, "HKDF", "deriveBits");
        const derived = await backend.hkdfSha256(
          ikm,
          toUint8ArrayCopy(params.salt),
          toUint8ArrayCopy(params.info),
          length / 8,
        );
        return toArrayBuffer(derived);
      }
      if (name !== "ECDH") {
        throw new Error(`Unsupported deriveBits algorithm: ${name}`);
      }
      const params = algorithm as EcdhKeyDeriveParams;
      if (baseKey.type !== "private") {
        throw new Error("ECDH deriveBits requires a private baseKey.");
      }
      if (params.public.type !== "public") {
        throw new Error("ECDH deriveBits requires a public peer key.");
      }
      const privateBytes = readKeyBytes(baseKey, "ECDH", "deriveBits");
      const publicBytes = readKeyBytes(params.public, "ECDH");
      const derived = await backend.ecdhDeriveBits(privateBytes, publicBytes, length);
      return toArrayBuffer(derived);
    },

    async deriveKey(
      algorithm: AlgorithmIdentifier,
      baseKey: CryptoKey,
      derivedKeyType: AlgorithmIdentifier,
      extractable: boolean,
      keyUsages: ReadonlyArray<KeyUsage>,
    ): Promise<CryptoKey> {
      const derivedName = algorithmName(derivedKeyType);
      if (derivedName !== "AES-GCM") {
        throw new Error(`Unsupported derivedKeyType: ${derivedName}`);
      }
      const bitLength =
        typeof derivedKeyType === "object" && "length" in derivedKeyType
          ? Number((derivedKeyType as AesDerivedKeyParams).length)
          : 256;
      if (![128, 192, 256].includes(bitLength)) {
        throw new Error(`Unsupported AES-GCM derived key length: ${String(bitLength)}`);
      }
      const byteLength = bitLength / 8;
      const name = algorithmName(algorithm);

      let derivedBytes: Uint8Array;
      if (name === "HKDF") {
        const params = algorithm as HkdfParams;
        assertSha256Hash(params.hash);
        const ikm = readKeyBytes(baseKey, "HKDF", "deriveKey");
        derivedBytes = await backend.hkdfSha256(
          ikm,
          toUint8ArrayCopy(params.salt),
          toUint8ArrayCopy(params.info),
          byteLength,
        );
      } else if (name === "PBKDF2") {
        const params = algorithm as Pbkdf2Params;
        assertSha256Hash(params.hash);
        const password = readKeyBytes(baseKey, "PBKDF2", "deriveKey");
        derivedBytes = await backend.pbkdf2Sha256(
          password,
          toUint8ArrayCopy(params.salt),
          params.iterations,
          byteLength,
        );
      } else {
        throw new Error(`Unsupported deriveKey algorithm: ${name}`);
      }

      return makeKey(
        "secret",
        { name: "AES-GCM", length: bitLength } as AesKeyAlgorithm,
        extractable,
        keyUsages,
        derivedBytes,
      );
    },

    async encrypt(
      algorithm: AlgorithmIdentifier,
      key: CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer> {
      if (algorithmName(algorithm) !== "AES-GCM") {
        throw new Error(`Unsupported encrypt algorithm: ${algorithmName(algorithm)}`);
      }
      const params = algorithm as AesGcmParams;
      if (params.tagLength !== undefined && params.tagLength !== 128) {
        throw new Error(`Unsupported AES-GCM tagLength: ${String(params.tagLength)}`);
      }
      const keyBytes = readKeyBytes(key, "AES-GCM", "encrypt");
      const iv = toUint8ArrayCopy(params.iv);
      const aad = params.additionalData ? toUint8ArrayCopy(params.additionalData) : null;
      const result = await backend.aesGcmEncrypt(keyBytes, iv, toUint8ArrayCopy(data), aad);
      return toArrayBuffer(result);
    },

    async decrypt(
      algorithm: AlgorithmIdentifier,
      key: CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer> {
      if (algorithmName(algorithm) !== "AES-GCM") {
        throw new Error(`Unsupported decrypt algorithm: ${algorithmName(algorithm)}`);
      }
      const params = algorithm as AesGcmParams;
      if (params.tagLength !== undefined && params.tagLength !== 128) {
        throw new Error(`Unsupported AES-GCM tagLength: ${String(params.tagLength)}`);
      }
      const keyBytes = readKeyBytes(key, "AES-GCM", "decrypt");
      const iv = toUint8ArrayCopy(params.iv);
      const aad = params.additionalData ? toUint8ArrayCopy(params.additionalData) : null;
      const result = await backend.aesGcmDecrypt(keyBytes, iv, toUint8ArrayCopy(data), aad);
      return toArrayBuffer(result);
    },

    async sign(
      algorithm: AlgorithmIdentifier,
      key: CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer> {
      const name = algorithmName(algorithm);
      if (name === "HMAC") {
        const keyBytes = readKeyBytes(key, "HMAC", "sign");
        const msgBytes = toUint8ArrayCopy(data);
        if (backend.hmacSha256) {
          return toArrayBuffer(await backend.hmacSha256(keyBytes, msgBytes));
        }
        // RFC 2104 fallback when running on an older native build without hmacSha256.
        const blockSize = 64;
        const normalizedKey =
          keyBytes.byteLength > blockSize ? await backend.sha256(keyBytes) : keyBytes;
        const oPad = new Uint8Array(blockSize + 32);
        const iPad = new Uint8Array(blockSize + msgBytes.byteLength);
        for (let i = 0; i < blockSize; i++) {
          const b = i < normalizedKey.byteLength ? normalizedKey[i]! : 0;
          oPad[i] = b ^ 0x5c;
          iPad[i] = b ^ 0x36;
        }
        iPad.set(msgBytes, blockSize);
        const inner = await backend.sha256(iPad);
        oPad.set(inner, blockSize);
        return toArrayBuffer(await backend.sha256(oPad));
      }
      if (name !== "ECDSA") {
        throw new Error(`Unsupported sign algorithm: ${name}`);
      }
      assertSha256Hash((algorithm as EcdsaParams).hash);
      const privateBytes = readKeyBytes(key, "ECDSA", "sign");
      return toArrayBuffer(await backend.ecdsaSignSha256(privateBytes, toUint8ArrayCopy(data)));
    },
  };

  return subtle as unknown as SubtleCrypto;
}

function loadNativeBackend(): NativeCryptoBackend | null {
  try {
    const expo = require("expo") as typeof import("expo");
    return expo.requireOptionalNativeModule<NativeCryptoBackend>("NostrekaCrypto");
  } catch {
    return null;
  }
}

function loadExpoCryptoRandomValues(): (<T extends ArrayBufferView>(array: T) => T) | null {
  try {
    const expoCrypto = require("expo-crypto") as typeof import("expo-crypto");
    if (typeof expoCrypto.getRandomValues === "function") {
      return (array) => {
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        expoCrypto.getRandomValues(bytes);
        return array;
      };
    }
  } catch {
    // Fall back to NostrekaCrypto.getRandomBytes when expo-crypto is unavailable.
  }
  return null;
}

class ShimEvent {
  readonly type: string;
  readonly defaultPrevented = false;
  constructor(type: string) {
    this.type = type;
  }
}

class ShimMessageEvent extends ShimEvent {
  readonly data: unknown;
  constructor(type: string, init?: { readonly data?: unknown }) {
    super(type);
    this.data = init?.data;
  }
}

class ShimEventTarget {
  readonly #listeners = new Map<
    string,
    Array<{ readonly listener: EventListenerOrEventListenerObject; readonly once: boolean }>
  >();

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (listener === null) return;
    const entries = this.#listeners.get(type) ?? [];
    if (entries.some((entry) => entry.listener === listener)) return;
    entries.push({ listener, once: typeof options === "object" && options?.once === true });
    this.#listeners.set(type, entries);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (listener === null) return;
    const entries = this.#listeners.get(type);
    if (entries === undefined) return;
    this.#listeners.set(
      type,
      entries.filter((entry) => entry.listener !== listener),
    );
  }

  dispatchEvent(event: Event): boolean {
    const entries = this.#listeners.get(event.type);
    if (entries === undefined || entries.length === 0) return true;
    const snapshot = [...entries];
    this.#listeners.set(
      event.type,
      entries.filter((entry) => !entry.once),
    );
    for (const entry of snapshot) {
      if (typeof entry.listener === "function") {
        entry.listener.call(this, event);
      } else {
        entry.listener.handleEvent(event);
      }
    }
    return !event.defaultPrevented;
  }
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof Uint8Array) return value.slice() as T;
  if (value instanceof ArrayBuffer) return value.slice(0) as T;
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as T;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = cloneValue(item);
  }
  return copy as T;
}

export function installHermesRuntimeShims(): void {
  const g = globalThis as Record<string, unknown>;

  if (typeof Promise.withResolvers !== "function") {
    Promise.withResolvers = function withResolvers<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }

  if (typeof g.Event !== "function") {
    g.Event = ShimEvent;
  }
  if (typeof g.MessageEvent !== "function") {
    g.MessageEvent = ShimMessageEvent;
  }
  if (typeof g.EventTarget !== "function") {
    g.EventTarget = ShimEventTarget;
  }
  if (typeof g.structuredClone !== "function") {
    g.structuredClone = cloneValue;
  }
  if (
    typeof AbortSignal !== "undefined" &&
    typeof AbortSignal.prototype.throwIfAborted !== "function"
  ) {
    AbortSignal.prototype.throwIfAborted = function throwIfAborted(this: AbortSignal) {
      if (this.aborted) {
        throw this.reason ?? new Error("The operation was aborted.");
      }
    };
  }
}

export interface InstallNostrekaWebCryptoOptions {
  readonly backend?: NativeCryptoBackend | null;
  readonly force?: boolean;
}

let installed = false;

export function installNostrekaWebCrypto(options: InstallNostrekaWebCryptoOptions = {}): boolean {
  installHermesRuntimeShims();

  if (installed && options.force !== true) {
    return typeof globalThis.crypto?.subtle !== "undefined";
  }

  const existingCrypto = globalThis.crypto as (Crypto & { subtle?: SubtleCrypto }) | undefined;
  const needsRandom =
    options.force === true || typeof existingCrypto?.getRandomValues !== "function";
  const needsSubtle = options.force === true || typeof existingCrypto?.subtle === "undefined";

  if (!needsRandom && !needsSubtle) {
    installed = true;
    return true;
  }

  const backend = options.backend !== undefined ? options.backend : loadNativeBackend();
  const expoRandom = loadExpoCryptoRandomValues();

  const getRandomValues = <T extends ArrayBufferView>(array: T): T => {
    if (expoRandom !== null) {
      return expoRandom(array);
    }
    if (backend?.getRandomBytes) {
      const target = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      target.set(backend.getRandomBytes(target.byteLength));
      return array;
    }
    if (typeof existingCrypto?.getRandomValues === "function") {
      return existingCrypto.getRandomValues(array as Parameters<Crypto["getRandomValues"]>[0]) as T;
    }
    throw new Error("No secure random generator is available on this runtime.");
  };

  const subtle =
    needsSubtle && backend !== null ? createNativeSubtleCrypto(backend) : existingCrypto?.subtle;

  const randomUUID = () => {
    const bytes = getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  };

  const nextCrypto = Object.assign(existingCrypto ?? {}, {
    ...(typeof existingCrypto?.randomUUID === "function" ? {} : { randomUUID }),
    ...(needsRandom ? { getRandomValues } : {}),
    ...(subtle !== undefined ? { subtle } : {}),
  });

  if (globalThis.crypto !== nextCrypto) {
    Object.defineProperty(globalThis, "crypto", {
      value: nextCrypto,
      configurable: true,
      writable: true,
    });
  }

  installed = subtle !== undefined;
  return installed;
}

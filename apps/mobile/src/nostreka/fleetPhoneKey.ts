export type PhoneKeyBiometry = "face-id" | "biometric";

export interface StoredPhoneKey {
  readonly owner: string;
  readonly recipient: string;
  readonly context: string;
  readonly salt: string;
  readonly key: string;
  readonly ownerKey: string;
}

export interface PhoneKeyMetadata {
  readonly enabled: true;
  readonly biometry: PhoneKeyBiometry;
  readonly salt: string;
  readonly recipient: string;
}

export type PhoneKeyReadResult =
  | { readonly status: "ok"; readonly key: StoredPhoneKey }
  | { readonly status: "not-enabled" }
  | { readonly status: "biometric-changed" }
  | { readonly status: "cancelled" };

const PHONE_KEY_SERVICE = "nostreka.fleet.phoneKey";
const PHONE_KEY_ITEM = "nostreka.fleet.phoneKey.v1";
const PHONE_KEY_META_ITEM = "nostreka.fleet.phoneKey.meta.v1";

async function isIosPlatform(): Promise<boolean> {
  try {
    const { Platform } = await import("react-native");
    return Platform.OS === "ios";
  } catch {
    return false;
  }
}

/** An iPhone SE and most iPads have Touch ID, so only the others are asked for Face ID by name. */
export async function currentPhoneBiometry(): Promise<PhoneKeyBiometry> {
  if (!(await isIosPlatform())) return "biometric";
  const { modelId, modelName } = await import("expo-device");
  const touchId =
    ["iPhone12,8", "iPhone14,6"].includes(modelId ?? "") ||
    (modelId?.startsWith("iPad") && !modelName?.includes("Pro"));
  return touchId ? "biometric" : "face-id";
}

export async function canUseStrongBiometrics(): Promise<boolean> {
  try {
    const SecureStore = await import("expo-secure-store");
    return SecureStore.canUseBiometricAuthentication();
  } catch {
    return false;
  }
}

export async function loadPhoneKeyMetadata(): Promise<PhoneKeyMetadata | null> {
  try {
    const SecureStore = await import("expo-secure-store");
    const raw = await SecureStore.getItemAsync(PHONE_KEY_META_ITEM, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PhoneKeyMetadata>;
    if (
      parsed?.enabled === true &&
      (parsed.biometry === "face-id" || parsed.biometry === "biometric") &&
      typeof parsed.salt === "string" &&
      typeof parsed.recipient === "string"
    ) {
      return parsed as PhoneKeyMetadata;
    }
    return null;
  } catch {
    return null;
  }
}

export async function savePhoneKey(
  key: StoredPhoneKey,
  authenticationPrompt: string,
  { verify = true }: { readonly verify?: boolean } = {},
): Promise<PhoneKeyMetadata> {
  const SecureStore = await import("expo-secure-store");
  if (!SecureStore.canUseBiometricAuthentication()) {
    throw new Error("Biometric authentication is not available on this device.");
  }
  const biometry = await currentPhoneBiometry();
  const storeOptions = {
    keychainService: PHONE_KEY_SERVICE,
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    requireAuthentication: true,
    authenticationPrompt,
  };
  // iOS cannot update an entry that a new face or fingerprint has locked for good.
  await clearPhoneKey();
  await SecureStore.setItemAsync(PHONE_KEY_ITEM, JSON.stringify(key), storeOptions);
  // On iOS, SecItemAdd does not prompt Face ID until the first read. Verify immediately so
  // the user confirms with biometrics now and we know the entry is readable.
  if (verify && (await isIosPlatform())) {
    try {
      const check = await SecureStore.getItemAsync(PHONE_KEY_ITEM, storeOptions);
      if (!check) throw new Error("Biometric confirmation did not return the saved key.");
    } catch (error) {
      await clearPhoneKey();
      throw error;
    }
  }
  const meta: PhoneKeyMetadata = {
    enabled: true,
    biometry,
    salt: key.salt,
    recipient: key.recipient,
  };
  await SecureStore.setItemAsync(PHONE_KEY_META_ITEM, JSON.stringify(meta), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return meta;
}

export async function readPhoneKey(authenticationPrompt: string): Promise<PhoneKeyReadResult> {
  const meta = await loadPhoneKeyMetadata();
  if (!meta) return { status: "not-enabled" };
  const SecureStore = await import("expo-secure-store");
  try {
    const raw = await SecureStore.getItemAsync(PHONE_KEY_ITEM, {
      keychainService: PHONE_KEY_SERVICE,
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      requireAuthentication: true,
      authenticationPrompt,
    });
    // Both iOS (.biometryCurrentSet) and Android (KeyPermanentlyInvalidatedException) return null
    // when a new face or fingerprint was enrolled after the key was stored.
    if (!raw) {
      await clearPhoneKey();
      return { status: "biometric-changed" };
    }
    const parsed = JSON.parse(raw) as Partial<StoredPhoneKey>;
    if (
      typeof parsed?.owner === "string" &&
      typeof parsed?.recipient === "string" &&
      typeof parsed?.context === "string" &&
      typeof parsed?.salt === "string" &&
      typeof parsed?.key === "string" &&
      typeof parsed?.ownerKey === "string"
    ) {
      return { status: "ok", key: parsed as StoredPhoneKey };
    }
    await clearPhoneKey();
    return { status: "biometric-changed" };
  } catch {
    return { status: "cancelled" };
  }
}

export async function clearPhoneKey(): Promise<void> {
  const SecureStore = await import("expo-secure-store");
  await Promise.all([
    SecureStore.deleteItemAsync(PHONE_KEY_ITEM, {
      keychainService: PHONE_KEY_SERVICE,
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
    SecureStore.deleteItemAsync(PHONE_KEY_META_ITEM, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  ]);
}

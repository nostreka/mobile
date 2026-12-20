import type { ConnectCredentials } from "./connect/NostrekaConnect.d.mts";
import type { ConnectPush } from "./connectSession";
import type { SandboxJsonStore } from "./sandboxStore";

type Device = Pick<ConnectCredentials, "origin" | "access">;

interface PushOptions {
  readonly environment: "development" | "production";
  readonly bundleId: string;
  readonly fetch: typeof fetch;
  readonly keyOwner: SandboxJsonStore;
  readonly publicKey: () => Promise<string>;
  readonly removeKey: () => Promise<void>;
  readonly readToken: () => Promise<string | null>;
  readonly publish: (key: { publicKey: string; finished: boolean } | null) => void;
}

export class PushRegistration implements ConnectPush {
  #device: (Device & { pairingId: string }) | undefined;
  #keyOperations = Promise.resolve();
  #finished: boolean | undefined;
  #publicKey: string | undefined;
  #writes = Promise.resolve();
  #revision = 0;
  readonly #options: PushOptions;

  constructor(options: PushOptions) {
    this.#options = options;
  }

  connect({
    credentials: { origin, access },
    pairingId,
  }: {
    credentials: Device;
    pairingId: string;
  }) {
    if (this.#device?.pairingId !== pairingId) {
      this.#publicKey = undefined;
      this.#options.publish(null);
    }
    this.#device = { origin, access, pairingId };
    void this.refresh();
  }

  setFinished(enabled: boolean) {
    if (enabled === this.#finished) return;
    this.#finished = enabled;
    this.#publish();
  }

  async #loadKey(pairingId: string) {
    const { keyOwner, removeKey, publicKey } = this.#options;
    // A matching record proves this pairing already completed its initial wipe.
    if ((await keyOwner.load()) !== pairingId) {
      await removeKey();
      await keyOwner.save(pairingId);
    }
    return publicKey();
  }

  #publish() {
    if (this.#publicKey && this.#finished !== undefined)
      this.#options.publish({ publicKey: this.#publicKey, finished: this.#finished });
  }

  async refresh(observedToken?: string) {
    const device = this.#device;
    if (!device) return;
    const revision = ++this.#revision;
    if (!this.#publicKey) {
      this.#keyOperations = this.#keyOperations
        .then(async () => {
          if (this.#publicKey || device !== this.#device) return;
          const key = await this.#loadKey(device.pairingId);
          if (device !== this.#device) return;
          this.#publicKey = key;
          this.#publish();
        })
        .catch(() => console.warn("Could not load the notification key."));
      await this.#keyOperations;
      if (!this.#publicKey || revision !== this.#revision) return;
    }
    try {
      const token = observedToken ?? (await this.#options.readToken());
      if (revision !== this.#revision) return;
      await this.#write(device, token);
    } catch {
      console.warn("Could not read the APNs token.");
    }
  }

  async clear(credentials?: Device) {
    const device = this.#device ?? credentials;
    this.#device = undefined;
    this.#revision++;
    this.#options.publish(null);
    this.#publicKey = undefined;
    const deletion = device ? this.#write(device, null) : undefined;
    this.#keyOperations = this.#keyOperations.then(async () => {
      await this.#options.keyOwner
        .delete()
        .catch(() => console.warn("Could not clear the notification key owner."));
      await this.#options
        .removeKey()
        .catch(() => console.warn("Could not remove the notification key."));
    });
    await Promise.all([this.#keyOperations, deletion]);
  }

  // A slow PUT must never arrive after the DELETE for the same device.
  #write({ origin, access }: Device, token: string | null) {
    const { bundleId, environment, fetch } = this.#options;
    this.#writes = this.#writes.then(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      try {
        const result = await fetch(new URL("/v1/push", origin).href, {
          method: token ? "PUT" : "DELETE",
          credentials: "omit",
          redirect: "error",
          signal: controller.signal,
          headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
          ...(token ? { body: JSON.stringify({ token, environment, bundleId }) } : {}),
        });
        if (!result.ok) throw new Error("Push registration failed.");
      } catch {
        console.warn("Could not update push registration on Connect.");
      } finally {
        clearTimeout(timer);
      }
    });
    return this.#writes;
  }
}

import type { ConnectCredentials } from "./connect/NostrekaConnect.d.mts";
import type { ConnectPush } from "./connectSession";

type Device = Pick<ConnectCredentials, "origin" | "access">;

interface PushOptions {
  readonly environment: "development" | "production";
  readonly bundleId: string;
  readonly fetch: typeof fetch;
  readonly publicKey: () => Promise<string>;
  readonly removeKey: () => Promise<void>;
  readonly readToken: () => Promise<string | null>;
  readonly publish: (key: { publicKey: string; finished: boolean } | null) => void;
}

export class PushRegistration implements ConnectPush {
  #device: Device | undefined;
  #finished: boolean | undefined;
  #key: Promise<string> | undefined;
  #writes = Promise.resolve();
  #revision = 0;
  readonly #options: PushOptions;

  constructor(options: PushOptions) {
    this.#options = options;
  }

  connect({ origin, access }: Device) {
    this.#device = { origin, access };
    this.#publish();
    void this.refresh();
  }

  setFinished(enabled: boolean) {
    if (enabled === this.#finished) return;
    this.#finished = enabled;
    this.#publish();
  }

  #publish() {
    const device = this.#device;
    const finished = this.#finished;
    if (!device || finished === undefined) return;
    const key = (this.#key ??= this.#options.publicKey());
    void key.then(
      (publicKey) => {
        if (device === this.#device && finished === this.#finished)
          this.#options.publish({ publicKey, finished });
      },
      () => {
        if (this.#key === key) this.#key = undefined;
        console.warn("Could not load the notification key.");
      },
    );
  }

  async refresh(observedToken?: string) {
    const device = this.#device;
    if (!device) return;
    const revision = ++this.#revision;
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
    const key = this.#key;
    this.#key = undefined;
    const deletion = device ? this.#write(device, null) : undefined;
    await key?.catch(() => {});
    await this.#options.removeKey().catch(() => {
      console.warn("Could not remove the notification key.");
    });
    await deletion;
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

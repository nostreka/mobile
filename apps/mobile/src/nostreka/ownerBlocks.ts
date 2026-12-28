import type { OwnerBlock } from "./connect/transport.d.mts";

/** A block signed on this phone that Connect has not accepted yet. */
export interface PendingOwnerBlock {
  readonly block: OwnerBlock;
  readonly name: string;
  /** Computers that saved it. */
  readonly confirmed: ReadonlyArray<string>;
}

export interface OwnerBlockStore {
  load(): Promise<ReadonlyArray<PendingOwnerBlock>>;
  save(blocks: ReadonlyArray<PendingOwnerBlock>): Promise<void>;
}

const KEYCHAIN_KEY = "nostreka.connect.owner-blocks.v1";

/** Apart from the profile, so signing this phone out does not forget a block. */
export function createExpoOwnerBlockStore(): OwnerBlockStore {
  return {
    async load() {
      const SecureStore = await import("expo-secure-store");
      const raw = await SecureStore.getItemAsync(KEYCHAIN_KEY, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      return raw ? (JSON.parse(raw) as ReadonlyArray<PendingOwnerBlock>) : [];
    },
    async save(blocks) {
      const SecureStore = await import("expo-secure-store");
      const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
      if (blocks.length === 0) await SecureStore.deleteItemAsync(KEYCHAIN_KEY, options);
      else await SecureStore.setItemAsync(KEYCHAIN_KEY, JSON.stringify(blocks), options);
    },
  };
}

export class OwnerBlocks {
  readonly #store: OwnerBlockStore;
  readonly #listeners = new Set<() => void>();
  #blocks: ReadonlyArray<PendingOwnerBlock> = [];
  #loading: Promise<void> | undefined;
  #writes: Promise<void> = Promise.resolve();

  constructor(store: OwnerBlockStore) {
    this.#store = store;
  }

  readonly getSnapshot = () => this.#blocks;

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  load(): Promise<void> {
    return (this.#loading ??= this.#store.load().then(
      (blocks) => this.#show(blocks),
      (error: unknown) => {
        this.#loading = undefined;
        throw error;
      },
    ));
  }

  /** Rejects when the phone could not save them. Nothing may be sent then. */
  async add(blocks: ReadonlyArray<PendingOwnerBlock>): Promise<void> {
    // Saving over a list that could not be read would lose its blocks.
    await this.load();
    const targets = new Set(blocks.map(({ block }) => block.target));
    await this.#change((saved) => [
      ...saved.filter(({ block }) => !targets.has(block.target)),
      ...blocks,
    ]);
  }

  confirm({ signature }: OwnerBlock, hostId: string): Promise<void> {
    return this.#change((saved) =>
      saved.map((entry) =>
        entry.block.signature === signature && !entry.confirmed.includes(hostId)
          ? { ...entry, confirmed: [...entry.confirmed, hostId] }
          : entry,
      ),
    );
  }

  remove({ signature }: OwnerBlock): Promise<void> {
    return this.#change((saved) => saved.filter(({ block }) => block.signature !== signature));
  }

  clear(): Promise<void> {
    this.#loading = Promise.resolve();
    return this.#change(() => []);
  }

  #change(
    edit: (blocks: ReadonlyArray<PendingOwnerBlock>) => ReadonlyArray<PendingOwnerBlock>,
  ): Promise<void> {
    const write = this.#writes.then(async () => {
      const next = edit(this.#blocks);
      await this.#store.save(next);
      this.#show(next);
    });
    this.#writes = write.catch(() => {});
    return write;
  }

  #show(blocks: ReadonlyArray<PendingOwnerBlock>): void {
    this.#blocks = blocks;
    for (const listener of this.#listeners) listener();
  }
}

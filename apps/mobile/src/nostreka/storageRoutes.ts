import { StorageError, storageClient, type StorageClient } from "./connect/storage";
import type { ConnectChannelLike } from "./connect/transport.d.mts";
import { raceWithAbort } from "./hostRouter";

const IDLE_MS = 60_000;

interface StorageRoute {
  readonly open: (signal: AbortSignal) => Promise<ConnectChannelLike>;
  readonly removed: AbortController;
  /** Known only from the authenticated hello: a Connect route names the operator, not its storage. */
  hostId?: string;
  /** Answered as another host; stays closed until Connect grants the route again. */
  invalid: boolean;
  link: { readonly channel: ConnectChannelLike; readonly storage: StorageClient } | null;
  opening: Promise<StorageClient> | null;
  users: number;
  idle?: ReturnType<typeof setTimeout>;
}

const offline = () =>
  new StorageError({ status: 503, message: "The storage computer is offline." });
const ended = () => new StorageError({ status: 401, message: "Storage access ended." });

/** This phone's own direct routes to the computers that keep Space folders. */
export class StorageRoutes {
  readonly #routes = new Map<string, StorageRoute>();
  readonly #ended = new Set<string>();

  register(routeId: string, open: StorageRoute["open"]) {
    this.#drop(routeId);
    this.#routes.set(routeId, {
      open,
      removed: new AbortController(),
      invalid: false,
      link: null,
      opening: null,
      users: 0,
    });
  }

  /** Connect took the grant away. */
  revoke(routeId: string) {
    const hostId = this.#drop(routeId)?.hostId;
    if (hostId) this.#ended.add(hostId);
  }

  clear() {
    for (const routeId of Array.from(this.#routes.keys())) this.#drop(routeId);
    this.#ended.clear();
  }

  /** Runs one operation on the host that proved it is `hostId`, keeping its channel open meanwhile. */
  async use<T>(
    hostId: string,
    run: (client: StorageClient) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const route = await this.#find(hostId, signal);
    route.users++;
    clearTimeout(route.idle);
    try {
      const client = await raceWithAbort(this.#connect(route), signal);
      route.link?.channel.recordUse?.();
      return await run(client);
    } finally {
      route.users--;
      this.#rest(route);
    }
  }

  #drop(routeId: string) {
    const route = this.#routes.get(routeId);
    if (!route) return;
    this.#routes.delete(routeId);
    clearTimeout(route.idle);
    route.removed.abort(offline());
    route.link?.channel.close();
    return route;
  }

  async #find(hostId: string, signal?: AbortSignal) {
    const routes = Array.from(this.#routes.values()).filter((route) => !route.invalid);
    const known = routes.find((route) => route.hostId === hostId);
    if (known) return known;
    const found = Promise.withResolvers<StorageRoute | undefined>();
    // One sleeping computer must not hold up the one that answers.
    void Promise.all(
      routes
        .filter((route) => !route.hostId)
        .map(async (route) => {
          await this.#connect(route).catch(() => undefined);
          this.#rest(route);
          if (route.hostId === hostId) found.resolve(route);
        }),
    ).then(() => found.resolve(undefined));
    const route = await raceWithAbort(found.promise, signal);
    if (route) return route;
    throw this.#ended.has(hostId) ? ended() : offline();
  }

  #connect(route: StorageRoute): Promise<StorageClient> {
    if (route.link?.channel.active) return Promise.resolve(route.link.storage);
    return (route.opening ??= this.#open(route).finally(() => {
      route.opening = null;
    }));
  }

  async #open(route: StorageRoute) {
    const { signal } = route.removed;
    const channel = await route.open(signal).catch(() => {
      throw offline();
    });
    try {
      const client = storageClient(channel);
      const hello = await client.call<{ storage?: number; hostId?: unknown } | undefined>(
        "hello",
        {},
        signal,
      );
      const hostId = hello?.storage === 1 ? hello.hostId : undefined;
      const taken = Array.from(this.#routes.values()).some(
        (other) => other !== route && other.hostId === hostId,
      );
      if (
        typeof hostId !== "string" ||
        !hostId ||
        taken ||
        (route.hostId !== undefined && route.hostId !== hostId)
      ) {
        route.invalid = true;
        throw new StorageError({ status: 403, message: "The storage computer is not the same." });
      }
      route.hostId = hostId;
      this.#ended.delete(hostId);
      route.link = { channel, storage: client };
      return client;
    } catch (error) {
      channel.close();
      throw error;
    }
  }

  #rest(route: StorageRoute) {
    clearTimeout(route.idle);
    if (route.users || !route.link?.channel.active) return;
    route.idle = setTimeout(() => route.link?.channel.close(), IDLE_MS);
  }
}

export const nostrekaStorageRoutes = new StorageRoutes();

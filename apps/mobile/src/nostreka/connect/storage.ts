// SPDX-License-Identifier: MPL-2.0
// Adapted from nostreka/nostreka@be7588bb98422ffb1f7201e89fc961ab347f56ec (storageExchange in web/page/exchange.js).
// Mobile adaptations: a download is one bounded chunk collected in memory, since Hermes has no TransformStream;
// only the operations the phone uses have their own function.
import * as Schema from "effect/Schema";

import type { ConnectChannelLike } from "./transport.d.mts";

const PIECE_BYTES = 48 * 1024;
export const SPACE_CHUNK_BYTES = 2 * 1024 * 1024;

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  status: Schema.Number,
  message: Schema.String,
}) {}
export const isStorageError = Schema.is(StorageError);

const failure = (status: number, message: string) => new StorageError({ status, message });

/** What a storage host needs to find a Space's folder; the home owns the binding. */
export interface StorageSpaceRef {
  readonly id: string;
  readonly name?: string;
  readonly folderName: string;
  readonly storageRootId: string;
}

export interface SpaceChunk {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly etag: string;
}

interface StorageReply {
  readonly id?: number;
  readonly ok?: boolean;
  readonly value?: unknown;
  readonly ready?: boolean;
  readonly start?: { readonly revisionId?: string };
  readonly end?: boolean;
  readonly bytesSent?: number;
  readonly status?: number;
  readonly error?: string;
}

interface PendingRequest {
  readonly receive: (reply: StorageReply) => void;
  readonly write: (bytes: Uint8Array) => void;
  readonly fail: (error: unknown) => void;
}

export type StorageClient = ReturnType<typeof storageClient>;

/** Storage has its own request IDs and binary frames, independent of conversation calls. */
export function storageClient(
  channel: ConnectChannelLike,
  { activityTimeoutMs = 30_000 }: { readonly activityTimeoutMs?: number } = {},
) {
  const pending = new Map<number, PendingRequest>();
  let next = 0;
  let closed: StorageError | undefined;
  const disconnected = () => closed ?? failure(503, "Storage host is offline.");
  const previousClose = channel.onclose;
  channel.onclose = (code) => {
    closed = code === 4003 ? failure(401, "Storage access ended.") : disconnected();
    for (const request of Array.from(pending.values())) request.fail(closed);
    previousClose?.(code);
  };
  channel.onmessage = (message) => {
    const reply = message as StorageReply | null | undefined;
    if (typeof reply?.id === "number") pending.get(reply.id)?.receive(reply);
  };
  channel.onbinary = (id, bytes) => {
    if (typeof id === "number") pending.get(id)?.write(bytes);
  };

  async function exchange(
    action: string,
    params: Record<string, unknown>,
    signal: AbortSignal | undefined,
    { upload, download }: { readonly upload?: Uint8Array; readonly download?: number } = {},
  ): Promise<unknown> {
    if (signal?.aborted) throw signal.reason ?? new Error("Aborted.");
    if (closed || !channel.active) throw disconnected();
    const id = ++next;
    const ready = Promise.withResolvers<void>();
    const done = Promise.withResolvers<unknown>();
    // A rejection can arrive before send() returns or while awaiting binary credit.
    ready.promise.catch(() => {});
    done.promise.catch(() => {});
    const body = download === undefined ? null : new Uint8Array(download);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: StorageReply["start"];
    let sent: number | undefined;
    let received = 0;

    const finish = () => {
      if (!pending.delete(id)) return false;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      return true;
    };
    const fail = (error: unknown) => {
      if (!finish()) return;
      ready.reject(error);
      done.reject(error);
    };
    const abort = (error: unknown) => {
      if (!pending.has(id)) return;
      fail(error);
      void channel.send({ id, abort: true }).catch(() => {});
    };
    const onAbort = () => abort(signal?.reason ?? new Error("Aborted."));
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => abort(failure(503, "Storage host timed out.")), activityTimeoutMs);
    };
    // The metadata and the bytes travel in separate lanes, so either can finish first.
    const settleDownload = () => {
      if (!start || sent === undefined || received < sent) return;
      if (received > sent) return abort(failure(502, "Incomplete download."));
      if (finish()) done.resolve({ ...start, bytes: body?.subarray(0, received) });
    };

    pending.set(id, {
      fail,
      receive(reply) {
        touch();
        if (reply.ready && upload) return ready.resolve();
        if (reply.start && body) {
          start = reply.start;
          return settleDownload();
        }
        if (reply.end && body) {
          sent = reply.bytesSent ?? -1;
          return settleDownload();
        }
        if (reply.ok && !body) {
          if (finish()) done.resolve(reply.value);
          return;
        }
        fail(failure(reply.status || 502, reply.error || "Storage request failed."));
      },
      write(bytes) {
        if (
          !body ||
          bytes.length === 0 ||
          bytes.length > PIECE_BYTES ||
          received + bytes.length > body.length
        ) {
          return abort(failure(502, "Invalid download frame."));
        }
        touch();
        body.set(bytes, received);
        received += bytes.length;
        settleDownload();
      },
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    touch();
    void (async () => {
      await channel.send({ ...params, id, action });
      if (!upload) return;
      await ready.promise;
      for (let i = 0; i < upload.length && pending.has(id); i += PIECE_BYTES) {
        touch();
        await channel.sendBinary(id, upload.subarray(i, i + PIECE_BYTES));
      }
      if (pending.has(id)) await channel.send({ id, end: true });
    })().catch(() => fail(disconnected()));
    return done.promise;
  }

  return {
    call: <T>(action: string, params: Record<string, unknown> = {}, signal?: AbortSignal) =>
      exchange(action, params, signal) as Promise<T>,
    async downloadChunk(
      space: StorageSpaceRef,
      { path, offset, length }: { path: string; offset: number; length: number },
      signal?: AbortSignal,
    ): Promise<SpaceChunk> {
      const reply = (await exchange(
        "read",
        { space, path, offset, length, allowHydrate: true, stream: true },
        signal,
        { download: length },
      )) as { readonly bytes: Uint8Array<ArrayBuffer>; readonly revisionId?: string };
      if (reply.bytes.length !== length) throw failure(409, "File size changed.");
      return { bytes: reply.bytes, etag: JSON.stringify(reply.revisionId) };
    },
    uploadChunk: (
      space: StorageSpaceRef,
      { uploadId, offset, bytes }: { uploadId: string; offset: number; bytes: Uint8Array },
      signal?: AbortSignal,
    ) =>
      exchange("uploadChunk", { space, uploadId, offset, size: bytes.length }, signal, {
        upload: bytes,
      }) as Promise<{ readonly offset: number }>,
  };
}

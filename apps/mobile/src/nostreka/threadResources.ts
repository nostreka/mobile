import {
  LocationId,
  ProjectEntry,
  ProjectListEntriesResult,
  ProjectSearchEntriesResult,
  ReviewDiffFileStat,
  type EnvironmentId,
  type ProjectListEntriesResult as ListResult,
  type ProjectSearchEntriesResult as SearchResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import { nostrekaConnectSession } from "./connectSession";
import { downloadAssetToCacheFile, nostrekaHostRouter } from "./hostRouter";
import type { RemoteThreadResourceInput } from "./remoteClient";

const UnavailableReason = Schema.Literals([
  "missing",
  "binary",
  "too-large",
  "no-repository",
  "changed",
]);
export type ThreadResourceUnavailableReason = typeof UnavailableReason.Type;

export const ThreadResourceChangeSourceSchema = Schema.Struct({
  locationId: Schema.NullOr(LocationId),
  rangeId: Schema.NullOr(Schema.String),
  cwd: Schema.String,
  title: Schema.String,
});
export type ThreadResourceChangeSource = typeof ThreadResourceChangeSourceSchema.Type;

const ThreadResourceResultSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("changes"),
    sources: Schema.Array(ThreadResourceChangeSourceSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal("diff"),
    diff: Schema.String,
    truncated: Schema.Boolean,
    files: Schema.Array(ReviewDiffFileStat),
  }),
  Schema.Struct({
    kind: Schema.Literal("list"),
    entries: Schema.Array(ProjectEntry),
    truncated: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("search"),
    files: Schema.Array(Schema.String),
    truncated: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("file"),
    path: Schema.String,
    contents: Schema.String,
    truncated: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("image"),
    path: Schema.String,
    mime: Schema.String,
    base64: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("download"),
    path: Schema.String,
    relativeUrl: Schema.String,
    sizeBytes: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    reason: UnavailableReason,
  }),
]);
export type ThreadResourceResult = typeof ThreadResourceResultSchema.Type;

const decodeResult = Schema.decodeUnknownSync(ThreadResourceResultSchema);

export class ThreadResourceError extends Schema.TaggedError<ThreadResourceError>()(
  "ThreadResourceError",
  {
    reason: Schema.Literals(["offline", "unsupported", "denied", "unavailable", "unexpected"]),
    unavailableReason: Schema.optional(UnavailableReason),
    message: Schema.optional(Schema.String),
  },
) {}

export const isThreadResourceError = Schema.is(ThreadResourceError);

export function formatThreadResourceError(error: unknown, resolve: MessageResolver): string | null {
  if (!isThreadResourceError(error)) return null;
  switch (error.reason) {
    case "offline":
      return resolve(msg("This computer is offline."));
    case "unsupported":
      return resolve(msg("This computer does not allow reading thread files over Connect."));
    case "denied":
      return resolve(msg("This computer denied file access for this thread."));
    case "unavailable":
      switch (error.unavailableReason) {
        case "missing":
          return resolve(msg("File not found."));
        case "binary":
          return resolve(msg("Binary file preview is unavailable."));
        case "too-large":
          return resolve(msg("This file or diff is too large to preview."));
        case "no-repository":
          return resolve(msg("No Git repository is available for this thread."));
        case "changed":
          return resolve(msg("The comparison changed. Refresh to see it."));
        default:
          return resolve(msg("File access is unavailable."));
      }
    case "unexpected":
      return error.message ?? resolve(msg("Could not read from this computer."));
  }
}

export interface ThreadResourceHostRecord {
  readonly hostId: string;
  readonly environmentId: EnvironmentId | null;
  readonly online: boolean;
  readonly httpBaseUrl: string;
}

export interface ThreadResourceClientLike {
  readonly channel: { readonly active: boolean };
  readonly readThreadResource?: (
    input: RemoteThreadResourceInput,
    signal?: AbortSignal,
  ) => Promise<unknown>;
}

export interface ThreadResourceDependencies {
  readonly findHost: (environmentId: EnvironmentId) => ThreadResourceHostRecord | null;
  readonly ensureHostClient: (
    hostId: string,
    signal?: AbortSignal,
  ) => Promise<ThreadResourceClientLike>;
  readonly downloadToCache: (
    url: string,
    options?: { readonly signal?: AbortSignal; readonly filename?: string },
  ) => Promise<{ readonly uri: string }>;
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `tr:${(hash >>> 0).toString(16)}`;
}

function wrapResourceEffect<A>(
  run: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, ThreadResourceError> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) =>
      isThreadResourceError(cause)
        ? cause
        : new ThreadResourceError({
            reason: "unexpected",
            ...(cause instanceof Error ? { message: cause.message } : {}),
          }),
  });
}

function directChildrenFromFlatPaths(
  paths: ReadonlyArray<string>,
  directoryPath: string,
): ReadonlyArray<ProjectEntry> {
  const prefix = directoryPath === "" ? "" : `${directoryPath}/`;
  const seen = new Map<string, ProjectEntry>();
  for (const filePath of paths) {
    if (prefix !== "" && !filePath.startsWith(prefix)) continue;
    const remainder = filePath.slice(prefix.length);
    const slashIndex = remainder.indexOf("/");
    if (slashIndex >= 0) {
      const childPath = `${prefix}${remainder.slice(0, slashIndex)}`;
      if (!seen.has(childPath)) {
        seen.set(childPath, ProjectEntry.make({ path: childPath, kind: "directory" }));
      }
    } else if (remainder.length > 0) {
      seen.set(filePath, ProjectEntry.make({ path: filePath, kind: "file" }));
    }
  }
  return [...seen.values()];
}

function basenameOf(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  return slash >= 0 ? filePath.slice(slash + 1) : filePath;
}

export interface ThreadResourceDiffData {
  readonly diff: string;
  readonly diffHash: string;
  readonly truncated: boolean;
  readonly files: ReadonlyArray<ReviewDiffFileStat>;
}

export interface ThreadResourceFileData {
  readonly path: string;
  readonly contents: string;
  readonly truncated: boolean;
}

export interface ThreadResourceImageData {
  readonly path: string;
  readonly mime: string;
  readonly base64: string;
  readonly dataUri: string;
}

export interface ThreadResourceDownloadData {
  readonly path: string;
  readonly url: string;
  readonly sizeBytes: number;
}

export function createThreadResourceAtoms(deps: ThreadResourceDependencies) {
  async function request(
    environmentId: EnvironmentId,
    input: RemoteThreadResourceInput,
    signal?: AbortSignal,
  ): Promise<ThreadResourceResult> {
    const host = deps.findHost(environmentId);
    if (host === null || !host.online) {
      throw new ThreadResourceError({ reason: "offline" });
    }
    const client = await deps.ensureHostClient(host.hostId, signal).catch((cause) => {
      if (signal?.aborted) throw cause;
      throw new ThreadResourceError({ reason: "offline" });
    });
    if (client.readThreadResource === undefined) {
      throw new ThreadResourceError({ reason: "unsupported" });
    }
    let raw: unknown;
    try {
      raw = await client.readThreadResource(input, signal);
    } catch (cause) {
      if (signal?.aborted) throw cause;
      if (!client.channel.active || !deps.findHost(environmentId)?.online) {
        throw new ThreadResourceError({ reason: "offline" });
      }
      throw new ThreadResourceError({ reason: "denied" });
    }
    try {
      return decodeResult(raw);
    } catch {
      throw new ThreadResourceError({ reason: "unexpected" });
    }
  }

  const changesFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.make(
        wrapResourceEffect(async (signal) => {
          const result = await request(environmentId, { threadId, kind: "changes" }, signal);
          if (result.kind === "changes") return result.sources;
          if (result.kind === "unavailable") {
            throw new ThreadResourceError({
              reason: "unavailable",
              unavailableReason: result.reason,
            });
          }
          throw new ThreadResourceError({ reason: "unexpected" });
        }),
      ),
    ),
  );

  const diffFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.family((key: string) => {
        const parsed = JSON.parse(key) as {
          readonly locationId: LocationId | null;
          readonly rangeId: string | null;
          readonly path?: string;
        };
        return Atom.make(
          wrapResourceEffect(async (signal): Promise<ThreadResourceDiffData> => {
            const result = await request(
              environmentId,
              {
                threadId,
                kind: "diff",
                locationId: parsed.locationId,
                rangeId: parsed.rangeId,
                ...(parsed.path !== undefined ? { path: parsed.path } : {}),
              },
              signal,
            );
            if (result.kind === "diff") {
              return {
                diff: result.diff,
                diffHash: hashText(
                  `${result.diff}\0${result.files.map((file) => `${file.path}:${file.additions}:${file.deletions}`).join(",")}`,
                ),
                truncated: result.truncated,
                files: result.files,
              };
            }
            if (result.kind === "unavailable") {
              throw new ThreadResourceError({
                reason: "unavailable",
                unavailableReason: result.reason,
              });
            }
            throw new ThreadResourceError({ reason: "unexpected" });
          }),
        );
      }),
    ),
  );

  const listFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.family((key: string) => {
        const { directoryPath, supportsList, supportsSearch } = JSON.parse(key) as {
          readonly directoryPath: string;
          readonly supportsList: boolean;
          readonly supportsSearch: boolean;
        };
        return Atom.make(
          wrapResourceEffect(async (signal): Promise<ListResult> => {
            if (supportsList) {
              const result = await request(
                environmentId,
                { threadId, kind: "list", directoryPath },
                signal,
              );
              if (result.kind === "list") {
                return ProjectListEntriesResult.make({
                  entries: result.entries,
                  truncated: result.truncated,
                });
              }
              if (result.kind === "unavailable") {
                throw new ThreadResourceError({
                  reason: "unavailable",
                  unavailableReason: result.reason,
                });
              }
              throw new ThreadResourceError({ reason: "unexpected" });
            }
            if (!supportsSearch) {
              throw new ThreadResourceError({ reason: "unsupported" });
            }
            // Older servers predate `kind: "list"`; project direct children from search results.
            const result = await request(
              environmentId,
              { threadId, kind: "search", query: directoryPath },
              signal,
            );
            if (result.kind === "search") {
              return ProjectListEntriesResult.make({
                entries: directChildrenFromFlatPaths(result.files, directoryPath),
                truncated: result.truncated,
              });
            }
            if (result.kind === "unavailable") {
              throw new ThreadResourceError({
                reason: "unavailable",
                unavailableReason: result.reason,
              });
            }
            throw new ThreadResourceError({ reason: "unexpected" });
          }),
        );
      }),
    ),
  );

  const searchFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.family((key: string) => {
        const { query, supportsSearch } = JSON.parse(key) as {
          readonly query: string;
          readonly supportsSearch: boolean;
        };
        return Atom.make(
          wrapResourceEffect(async (signal): Promise<SearchResult> => {
            if (!supportsSearch) {
              throw new ThreadResourceError({ reason: "unsupported" });
            }
            const result = await request(
              environmentId,
              { threadId, kind: "search", query },
              signal,
            );
            if (result.kind === "search") {
              return ProjectSearchEntriesResult.make({
                entries: result.files.map((path) => ({ path, kind: "file" as const })),
                truncated: result.truncated,
              });
            }
            if (result.kind === "unavailable") {
              throw new ThreadResourceError({
                reason: "unavailable",
                unavailableReason: result.reason,
              });
            }
            throw new ThreadResourceError({ reason: "unexpected" });
          }),
        );
      }),
    ),
  );

  const fileFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.family((path: string) =>
        Atom.make(
          wrapResourceEffect(async (signal): Promise<ThreadResourceFileData> => {
            const result = await request(environmentId, { threadId, kind: "file", path }, signal);
            if (result.kind === "file") {
              return {
                path: result.path,
                contents: result.contents,
                truncated: result.truncated,
              };
            }
            if (result.kind === "unavailable") {
              throw new ThreadResourceError({
                reason: "unavailable",
                unavailableReason: result.reason,
              });
            }
            throw new ThreadResourceError({ reason: "unexpected" });
          }),
        ),
      ),
    ),
  );

  const imageFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.family((path: string) =>
        Atom.make(
          wrapResourceEffect(async (signal): Promise<ThreadResourceImageData> => {
            const result = await request(
              environmentId,
              { threadId, kind: "image", path, inline: false },
              signal,
            );
            if (result.kind === "image") {
              return {
                path: result.path,
                mime: result.mime,
                base64: result.base64,
                dataUri: `data:${result.mime};base64,${result.base64}`,
              };
            }
            if (result.kind === "unavailable") {
              throw new ThreadResourceError({
                reason: "unavailable",
                unavailableReason: result.reason,
              });
            }
            throw new ThreadResourceError({ reason: "unexpected" });
          }),
        ),
      ),
    ),
  );

  const downloadFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.family((path: string) =>
        Atom.make(
          wrapResourceEffect(async (signal): Promise<ThreadResourceDownloadData> => {
            const host = deps.findHost(environmentId);
            if (host === null || !host.online) {
              throw new ThreadResourceError({ reason: "offline" });
            }
            const result = await request(
              environmentId,
              { threadId, kind: "download", path },
              signal,
            );
            if (result.kind === "download") {
              const remoteUrl = new URL(result.relativeUrl, host.httpBaseUrl).toString();
              const cached = await deps
                .downloadToCache(remoteUrl, { signal, filename: basenameOf(path) })
                .catch((cause) => {
                  if (signal?.aborted) throw cause;
                  throw new ThreadResourceError({
                    reason: deps.findHost(environmentId)?.online ? "unexpected" : "offline",
                    ...(cause instanceof Error ? { message: cause.message } : {}),
                  });
                });
              return {
                path: result.path,
                url: cached.uri,
                sizeBytes: result.sizeBytes,
              };
            }
            if (result.kind === "unavailable") {
              throw new ThreadResourceError({
                reason: "unavailable",
                unavailableReason: result.reason,
              });
            }
            throw new ThreadResourceError({ reason: "unexpected" });
          }),
        ),
      ),
    ),
  );

  return {
    changesAtom: (environmentId: EnvironmentId, threadId: ThreadId) =>
      changesFamily(environmentId)(threadId),
    diffAtom: (input: {
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly locationId: LocationId | null;
      readonly rangeId: string | null;
      readonly path?: string;
      readonly revision?: string;
    }) =>
      diffFamily(input.environmentId)(input.threadId)(
        JSON.stringify({
          locationId: input.locationId,
          rangeId: input.rangeId,
          ...(input.path !== undefined ? { path: input.path } : {}),
          ...(input.revision !== undefined ? { revision: input.revision } : {}),
        }),
      ),
    listAtom: (
      environmentId: EnvironmentId,
      threadId: ThreadId,
      directoryPath: string,
      supportsList: boolean,
      supportsSearch: boolean,
    ) =>
      listFamily(environmentId)(threadId)(
        JSON.stringify({ directoryPath, supportsList, supportsSearch }),
      ),
    searchAtom: (
      environmentId: EnvironmentId,
      threadId: ThreadId,
      query: string,
      supportsSearch: boolean,
    ) => searchFamily(environmentId)(threadId)(JSON.stringify({ query, supportsSearch })),
    fileAtom: (environmentId: EnvironmentId, threadId: ThreadId, path: string) =>
      fileFamily(environmentId)(threadId)(path),
    imageAtom: (environmentId: EnvironmentId, threadId: ThreadId, path: string) =>
      imageFamily(environmentId)(threadId)(path),
    downloadAtom: (environmentId: EnvironmentId, threadId: ThreadId, path: string) =>
      downloadFamily(environmentId)(threadId)(path),
  };
}

function findConnectHost(environmentId: EnvironmentId): ThreadResourceHostRecord | null {
  return (
    nostrekaConnectSession
      .getSnapshot()
      .authorizedHosts.find((row) => row.environmentId === environmentId) ?? null
  );
}

export function isConnectHostEnvironment(environmentId: EnvironmentId | null): boolean {
  return environmentId !== null && findConnectHost(environmentId) !== null;
}

const defaultAtoms = createThreadResourceAtoms({
  findHost: findConnectHost,
  ensureHostClient: (hostId, signal) => nostrekaHostRouter.ensureHostClient(hostId, signal),
  downloadToCache: (url, options) => downloadAssetToCacheFile(url, options),
});

export const threadResourceChangesAtom = defaultAtoms.changesAtom;
export const threadResourceDiffAtom = defaultAtoms.diffAtom;
export const threadResourceListAtom = defaultAtoms.listAtom;
export const threadResourceSearchAtom = defaultAtoms.searchAtom;
export const threadResourceFileAtom = defaultAtoms.fileAtom;
export const threadResourceImageAtom = defaultAtoms.imageAtom;
export const threadResourceDownloadAtom = defaultAtoms.downloadAtom;

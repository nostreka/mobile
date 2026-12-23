import {
  ProjectSearchEntriesResult,
  type EnvironmentId,
  type ProjectSearchEntriesResult as Entries,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import { nostrekaConnectSession } from "./connectSession";
import { nostrekaHostRouter } from "./hostRouter";

const Found = Schema.Struct({
  kind: Schema.Literal("search"),
  files: Schema.Array(Schema.String),
  truncated: Schema.Boolean,
});
const decodeFound = Schema.decodeUnknownSync(Found);
const NOTHING: Entries = ProjectSearchEntriesResult.make({ entries: [], truncated: false });

class ThreadFileSearchError extends Schema.TaggedError<ThreadFileSearchError>()(
  "ThreadFileSearchError",
  { cause: Schema.Defect() },
) {}

async function search(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  query: string,
  signal: AbortSignal,
): Promise<Entries> {
  const host = nostrekaConnectSession
    .getSnapshot()
    .authorizedHosts.find((row) => row.online && row.environmentId === environmentId);
  if (host === undefined) return NOTHING;
  const client = await nostrekaHostRouter.ensureHostClient(host.hostId, signal);
  if (client.readThreadResource === undefined) return NOTHING;
  const { files, truncated } = decodeFound(
    await client.readThreadResource({ threadId, kind: "search", query }, signal),
  );
  return { entries: files.map((path) => ({ path, kind: "file" })), truncated };
}

/** Files in a thread's folder by name, for a Connect session that cannot read the computer's files. */
const searchAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((threadId: ThreadId) =>
    Atom.family((query: string) =>
      Atom.make(
        Effect.tryPromise({
          try: (signal) => search(environmentId, threadId, query, signal),
          catch: (cause) => new ThreadFileSearchError({ cause }),
        }),
      ),
    ),
  ),
);

export const threadFileSearchAtom = (
  environmentId: EnvironmentId,
  threadId: ThreadId,
  query: string,
) => searchAtom(environmentId)(threadId)(query);

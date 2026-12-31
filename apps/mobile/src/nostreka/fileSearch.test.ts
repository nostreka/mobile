import {
  EnvironmentId,
  ThreadId,
  MessageId,
  OrchestrationV2GetMessageContextResult,
  OrchestrationMessageContext,
} from "@t3tools/contracts";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { serializeComposerMessageForServer } from "../lib/composerContext";
import {
  confirmedHits,
  matchingMessages,
  messageFiles,
  emptyPage,
  localMatches,
  mergeHits,
  scopeParams,
  threadPlace,
  unloadedThreads,
  unseenSpaces,
  type FileHit,
} from "./fileSearch";
import { chosenFile, folderEntry, selectionKey, toggleSelected } from "./spaceCollection";
import { fileChip, visibleSelection } from "./selectedFiles";
const decodeMessage = Schema.decodeUnknownSync(OrchestrationV2GetMessageContextResult);
const decodeContext = Schema.decodeUnknownSync(OrchestrationMessageContext);
const delivery: FileHit = {
  kind: "file",
  spaceId: "home",
  spaceName: "Home",
  name: "Budget.xlsx",
  collection: "delivery",
  itemId: "estimate",
  revisionId: "old",
  version: 2,
  updatedAt: "2026-12-29T10:00:00Z",
  match: { kind: "previousName", text: "Budget.xlsx" },
  fileRef: {
    version: 1,
    spaceId: "home",
    itemId: "estimate",
    revisionId: "old",
    currentRevisionId: "now",
    origin: "attachment",
    delivery: "confirmed",
  },
};
const offer = folderEntry("garden", {
  kind: "file",
  path: "Quotes/Offer.pdf",
  name: "Offer.pdf",
  revisionId: "f1",
  mime: "application/pdf",
  mtimeMs: 0,
  size: 10,
});

it("merges the local name with a message and keeps the selected older version when another search finds the newest", () => {
  const [latest] = mergeHits(
    [],
    [{ ...delivery, revisionId: "now", name: "Estimate.xlsx", version: 3 }],
  );
  const message = {
    kind: "message" as const,
    text: "Budget for the new house",
    ref: { source: "seszat", environmentId: "work", threadId: "thread", messageId: "message" },
  };
  const results = mergeHits(
    [latest!],
    [delivery, { ...delivery, match: message }, delivery, { ...delivery, kind: "folder" }],
  );
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({ revisionId: "old", currentRevisionId: "now", match: message });
  const selection = toggleSelected(null, results[0]!);
  expect(selection.has(selectionKey(latest!))).toBe(false);
  expect(chosenFile([...selection.values()][0]!, "home")).toMatchObject({
    itemId: "estimate",
    revisionId: "old",
    version: 2,
    attached: true,
  });
  expect(chosenFile(results[0]!, "garden").attached).toBe(false);
});

it("does not nominate a work thread to the home or leak unscoped local names into it", () => {
  const thread = { kind: "thread" as const, thread: { environmentId: "work", threadId: "a" } };
  expect(scopeParams("home", thread)).toEqual({ space: "home" });
  expect(localMatches([offer], "Offer", thread)).toEqual([]);
  expect(scopeParams("home", { kind: "project", id: "garden" })).toEqual({
    space: "home",
    projectId: "garden",
  });
  expect(localMatches([offer], "Offer", { kind: "project", id: "second" })).toEqual([]);
  expect(localMatches([offer], "Offer", { kind: "folder", id: "garden", path: "Quote" })).toEqual(
    [],
  );
  expect(localMatches([offer], "Offer", { kind: "folder", id: "garden", path: "Quotes" })).toEqual([
    offer,
  ]);
  expect(scopeParams("home", { kind: "everywhere" })).toEqual({ everywhere: true });
});

it("names only the active Spaces hidden from the Space asking for all files", () => {
  const spaces = [
    { id: "home" },
    { id: "hidden", visibleToOthers: false },
    { id: "private", seesOthers: false },
    { id: "archive", archived: true },
    { id: "garden", parentId: "hidden" },
  ];
  const all = { kind: "everywhere" } as const;
  expect(unseenSpaces("home", all, spaces)).toEqual(["hidden"]);
  expect(unseenSpaces("private", all, spaces)).toEqual(["home", "hidden"]);
  expect(unseenSpaces("hidden", all, spaces)).toEqual([]);
  expect(unseenSpaces("home", { kind: "space" }, spaces)).toEqual([]);
});

it("drops a late reply when access is revoked and ignores unconfirmed revisions", async () => {
  const controller = new AbortController();
  const answer = async () => ({
    ...emptyPage,
    items: [delivery, { ...delivery, revisionId: "wrong" }],
  });
  expect((await confirmedHits(["old"], answer, controller.signal)).items).toEqual([delivery]);
  const next = confirmedHits(["old"], answer, controller.signal);
  controller.abort();
  expect((await next).items).toEqual([]);
});

it("reads the exact message on its computer, confirms only its deliveries and drops the reply after a revoked grant", async () => {
  const threadId = ThreadId.make("thread"),
    messageId = MessageId.make("message");
  let granted = true;
  const options = {
    environmentId: EnvironmentId.make("work"),
    query: "house",
    threadIds: [threadId],
    rows: [{ threadId, messageId }],
    signal: new AbortController().signal,
    readable: () => granted,
    gap: { spaceId: "home", computer: "Laptop", source: "messages" as const },
    read: async () =>
      decodeMessage({
        thread: { id: threadId, deletedAt: null },
        messageId,
        targetIndex: 0,
        messages: [
          {
            messageId,
            text: "A new house ![plan.jpg](t3-context://v1/image/e40285db-be62-4a7d-8fa9-29e452857c3d)",
            streaming: false,
            attachments: [
              { fileRef: delivery.fileRef },
              { fileRef: { delivery: "pending", revisionId: "pending" } },
            ],
          },
        ],
      }),
  };
  const confirm = async (ids: string[]) => {
    expect(ids).toEqual(["old"]);
    return { ...emptyPage, items: [delivery] };
  };
  const page = await messageFiles({ ...options, confirm });
  expect(page.items).toMatchObject([
    {
      revisionId: "old",
      match: {
        kind: "message",
        text: "A new house plan.jpg",
        ref: { threadId: "thread", messageId: "message", environmentId: "work" },
      },
    },
  ]);
  const revoked = await messageFiles({
    ...options,
    confirm: async (ids) => {
      granted = false;
      return confirm(ids);
    },
  });
  expect(revoked).toMatchObject({
    items: [],
    incomplete: true,
    gaps: [{ source: "messages", computer: "Laptop" }],
  });
});

it("starts a search again for an older thread that moved, not for loaded threads or one that changes nothing", () => {
  const ref = (threadId: string) => ({ environmentId: "work", threadId });
  const version = (places: Record<string, string>, loaded: readonly string[] = []) =>
    unloadedThreads(
      Object.keys(places).map(ref),
      new Set(loaded.map((id) => threadPlace("work", id))),
      (_, id) => (places[id] ?? "personal") === "a",
    );
  const before = version({ older: "a" });
  expect(version({ older: "b" })).not.toBe(before);
  expect(version({ older: "a", another: "b" })).toBe(before);
  expect(version({ older: "a", loaded: "a" }, ["loaded"])).toBe(before);
});

it("searches settled threads that the phone has not loaded and says when something may be missing", async () => {
  const [loaded, older, tet, child] = ["loaded", "older", "tet", "child"].map((id) =>
    ThreadId.make(id),
  ) as [ThreadId, ThreadId, ThreadId, ThreadId];
  const match = (threadId: ThreadId, messageId: string) => ({
    threadId,
    messageId: MessageId.make(messageId),
  });
  const shell = (id: ThreadId, relationshipToParent: string | null = null) => ({
    id,
    lineage: { relationshipToParent },
  });
  type Search = Parameters<typeof matchingMessages>[0]["search"];
  const asked: unknown[] = [];
  const search = (async ({ threadIds, olderSettledBefore }: Parameters<Search>[0]) => {
    asked.push(olderSettledBefore ?? threadIds);
    if (olderSettledBefore)
      // One message for each thread, and not the one with the photo.
      return {
        matches: [match(older, "without file")],
        threads: [shell(loaded), shell(older), shell(tet), shell(child, "subagent")],
      };
    return { matches: threadIds?.includes(older) ? [match(older, "photo")] : [] };
  }) as unknown as Search;
  const options = { olderThan: "2026-12-01", search, allows: (id: ThreadId) => id !== tet };

  const found = await matchingMessages({ ...options, threadIds: [loaded] });
  expect(found).toEqual({
    threadIds: [loaded, older],
    rows: [match(older, "photo")],
    cut: false,
  });
  // Also when no loaded thread belongs to the scope.
  expect((await matchingMessages({ ...options, threadIds: [] })).rows).toHaveLength(1);

  asked.length = 0;
  await matchingMessages({ ...options, threadIds: [loaded], olderThan: null });
  expect(asked).toEqual([[loaded]]);

  const failing = (async (input: Parameters<Search>[0]) => {
    if (input.olderSettledBefore) throw new Error("offline");
    return { matches: [match(loaded, "own")] };
  }) as unknown as Search;
  expect(await matchingMessages({ ...options, threadIds: [loaded], search: failing })).toEqual({
    threadIds: [loaded],
    rows: [match(loaded, "own")],
    cut: true,
  });
  const full = (async () => ({
    matches: Array.from({ length: 50 }, (_, i) => match(loaded, String(i))),
  })) as unknown as Search;
  const limited = await matchingMessages({
    ...options,
    threadIds: [loaded],
    olderThan: null,
    search: full,
  });
  expect(limited.cut).toBe(true);
});

it("sends a single selection alongside the original text and attachment with only references in the quote", () => {
  const chip = fileChip(chosenFile(offer, "home"));
  const attached = chosenFile(mergeHits([], [delivery])[0]!, "home");
  const wire = serializeComposerMessageForServer(
    "Compare " + formatComposerContextReference(chip),
    { version: 1, records: [chip] },
    [{ selected: attached }],
  );
  expect(wire.text).toBe("Compare\n[Selected files](t3-context://v1/selection/selected_files)");
  const decoded = decodeContext(JSON.parse(JSON.stringify(wire.context)));
  expect(visibleSelection(wire.text, decoded.records)).toEqual({
    text: "Compare",
    names: ["Quotes/Offer.pdf"],
  });
  expect(decoded.records).toMatchObject([
    {
      kind: "selection",
      label: "Selected files",
      payload: {
        text: "Quotes/Offer.pdf",
        files: [
          {
            space: "garden",
            name: "Quotes/Offer.pdf",
            revisionId: "f1",
            collection: "folder",
            attached: false,
          },
          {
            space: "home",
            name: "Budget.xlsx",
            version: 2,
            itemId: "estimate",
            revisionId: "old",
            collection: "delivery",
            attached: true,
          },
        ],
      },
    },
  ]);
});

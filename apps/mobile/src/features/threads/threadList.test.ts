import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import {
  areAllVisibleThreadsSelected,
  beginThreadSelectionDelete,
  enterThreadSelection,
  exitThreadSelection,
  finishThreadSelectionDelete,
  IDLE_THREAD_SELECTION,
  pruneThreadSelection,
  removeSelectedThreadKeys,
  resolveBulkThreadActions,
  threadSelectionKey,
  toggleSelectAllThreads,
  toggleThreadSelection,
} from "@t3tools/client-runtime/state/thread-selection";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { planPinnedReorder } from "@t3tools/client-runtime/state/thread-sort";
import {
  createPendingThreadOrder,
  createThreadMovePlanner,
  threadOrderAfterMove,
  threadDropLifecycle,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { describe, expect, it, vi } from "vite-plus/test";
import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import {
  buildThreadListItems,
  getThreadListOrderedSection,
  layoutThreadListRowMenuActions,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  threadHasUnseenCompletion,
} from "./threadList";

const environmentId = EnvironmentId.make("environment-1");
const decodeThreadShell = Schema.decodeUnknownSync(OrchestrationV2ThreadShell);

function makeThread(
  input: Partial<EnvironmentThreadShell> & Pick<EnvironmentThreadShell, "id" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    environmentId,
    ...input,
  });
}

const NOW = "2026-06-02T00:00:00.000Z";

describe("layoutThreadListRowMenuActions", () => {
  const actions = (...ids: string[]): MenuAction[] => ids.map((id) => ({ id, title: id }));
  const leafIds = (items: readonly MenuAction[]): string[] =>
    items.flatMap((item) => (item.subactions ? leafIds(item.subactions) : [item.id!]));

  it("keeps primary actions and Delete at root while grouping secondary actions inside More", () => {
    const full = {
      direct: actions("settle", "snooze", "unpin", "select", "rename"),
      secondary: actions("mark-unread", "regenerate-title"),
      organize: actions(
        "move-workspace",
        "new-thread-on-branch",
        "arrange",
        "move-up",
        "move-down",
      ),
      handOff: actions("continue-elsewhere", "share-guest"),
      trailing: actions("copy-thread", "copy-thread-id", "auto-settle", "archive"),
      destructive: actions("delete"),
    };
    const laidOut = layoutThreadListRowMenuActions(full);

    expect(laidOut.map((action) => action.id)).toEqual([
      "settle",
      "snooze",
      "unpin",
      "select",
      "rename",
      "more",
      "delete",
    ]);
    const more = laidOut.find((action) => action.id === "more");
    expect(more?.subactions?.map((action) => action.id)).toEqual([
      "mark-unread",
      "regenerate-title",
      "organize-menu",
      "hand-off-menu",
      "copy-thread",
      "copy-thread-id",
      "auto-settle",
      "archive",
    ]);
    expect(leafIds(laidOut).toSorted()).toEqual(
      [
        ...full.direct,
        ...full.secondary,
        ...full.organize,
        ...full.handOff,
        ...full.trailing,
        ...full.destructive,
      ]
        .map((action) => action.id!)
        .toSorted(),
    );

    // A group with one entry shows that entry directly instead of a one-item submenu.
    const singleChild = layoutThreadListRowMenuActions({
      ...full,
      organize: actions("arrange"),
      handOff: actions("continue-elsewhere"),
    });
    expect(
      singleChild.find((action) => action.id === "more")?.subactions?.map((a) => a.id),
    ).toEqual([
      "mark-unread",
      "regenerate-title",
      "arrange",
      "continue-elsewhere",
      "copy-thread",
      "copy-thread-id",
      "auto-settle",
      "archive",
    ]);

    // More itself collapses when only one secondary entry exists, and omits when empty.
    const singleMore = layoutThreadListRowMenuActions({
      direct: actions("settle"),
      trailing: actions("copy-thread"),
      destructive: actions("delete"),
    });
    expect(singleMore.map((action) => action.id)).toEqual(["settle", "copy-thread", "delete"]);

    const minimal = layoutThreadListRowMenuActions({
      direct: actions("settle"),
      destructive: actions("delete"),
    });
    expect(minimal.map((action) => action.id)).toEqual(["settle", "delete"]);
  });
});

describe("resolveThreadListStatus", () => {
  it.each(["failed", "completed"] as const)(
    "preserves a cached %s outcome while disconnected",
    (status) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          status,
          latestRunId: RunId.make("run-ended"),
          latestRunCompletedAt: DateTime.makeUnsafe(NOW),
          lastVisitedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
        }),
      );
      const disconnected = { ...thread, connectionPhase: "reconnecting" as const };
      expect(resolveThreadListStatus(disconnected)).toBe(status === "failed" ? "failed" : "ready");
      expect(threadHasUnseenCompletion(disconnected)).toBe(threadHasUnseenCompletion(thread));
    },
  );

  it.each([
    ["connecting", "connecting"],
    ["reconnecting", "reconnecting"],
    ["offline", "offline"],
    ["connected", "working"],
  ] as const)(
    "presents cached running work with connection phase %s",
    (connectionPhase, expected) => {
      const thread = makeThread({
        id: ThreadId.make("disconnected"),
        title: "Disconnected",
        runtime: {
          status: "running",
          activeRunId: RunId.make("run-disconnected"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          updatedAt: NOW,
        },
        connectionPhase,
      });
      expect(resolveThreadListStatus(thread)).toBe(expected);
      expect(resolveThreadListStatus({ ...thread, hasPendingApprovals: true })).toBe("approval");
      expect(resolveThreadListStatus({ ...thread, hasPendingUserInput: true })).toBe("input");
    },
  );

  it("presents decoded thread waits as Waiting while preserving requests and older servers", () => {
    const raw = makeRawThreadShell({
      status: "running",
      activeRunId: RunId.make("run-wait"),
      latestRunId: RunId.make("run-wait"),
    });
    const present = (shell: unknown) => presentThreadShell(environmentId, decodeThreadShell(shell));

    expect(resolveThreadListStatus(present(raw))).toBe("working");
    const blocked = present({ ...raw, blockedOnThreadWait: true });
    expect(
      resolveThreadListStatus({
        ...blocked,
        hasPendingApprovals: true,
        hasPendingUserInput: true,
      }),
    ).toBe("approval");
    expect(resolveThreadListStatus({ ...blocked, hasPendingUserInput: true })).toBe("input");
    expect(resolveThreadListStatus(blocked)).toBe("waiting");
    expect(resolveThreadListStatus(present({ ...raw, blockedOnThreadWait: false }))).toBe(
      "working",
    );
  });

  it("settles a failure the user opened to ready in the row, keeping the raw status", () => {
    const failed = presentThreadShell(
      environmentId,
      makeRawThreadShell({
        status: "failed",
        latestRunId: RunId.make("run-failed"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
        lastVisitedAt: DateTime.makeUnsafe(NOW),
      }),
    );

    expect(resolveThreadListStatus(failed)).toBe("failed");
    expect(resolveThreadListRowStatus(failed)).toBe("ready");
    expect(resolveThreadListRowStatus({ ...failed, lastVisitedAt: null })).toBe("failed");
  });

  it("shows a waiting guest message as Request, after the agent's own requests", () => {
    const thread = presentThreadShell(
      environmentId,
      decodeThreadShell(makeRawThreadShell({ status: "running" })),
    );
    const guest = { ...thread, pendingGuestMessageCount: 1 };

    expect(resolveThreadListStatus(guest)).toBe("request");
    expect(resolveThreadListStatus({ ...guest, hasPendingUserInput: true })).toBe("input");
    expect(resolveThreadListStatus({ ...guest, hasPendingApprovals: true })).toBe("approval");
  });

  it.each([
    { roster: "dev server", task: { kind: "command" }, status: "ready" },
    { roster: "awaited command", task: { kind: "command", awaited: true }, status: "waiting" },
  ] as const)(
    "presents an unseen completion with a $roster roster as $status",
    ({ task, status }) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          latestRunId: RunId.make("run-background-completion"),
          status: "completed",
          latestRunCompletedAt: DateTime.makeUnsafe(NOW),
          lastVisitedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
          pendingBackgroundTasks: [{ taskId: "background-work", ...task }],
        }),
      );

      expect(resolveThreadListStatus(thread)).toBe(status);
      expect(threadHasUnseenCompletion(thread)).toBe(true);
    },
  );

  it.each(["interrupted", "cancelled"] as const)(
    "does not present a %s run as an unseen completion",
    (status) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          latestRunId: RunId.make("run-stopped"),
          status,
          latestRunCompletedAt: DateTime.makeUnsafe(NOW),
          lastVisitedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
        }),
      );

      expect(threadHasUnseenCompletion(thread)).toBe(false);
    },
  );
});

describe("search lists ranked matches", () => {
  const matchKey = (id: string) =>
    threadSearchMatchKey({ environmentId, threadId: ThreadId.make(id) });

  it("lists matches by rank across shelves, then threads listed for their messages", () => {
    const layout = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("notes"), title: "Deploy notes" }),
        makeThread({ id: ThreadId.make("mentioned"), title: "Weekly notes" }),
        makeThread({ id: ThreadId.make("exact"), title: "Deploy", settledOverride: "settled" }),
      ],
      environmentId: null,
      searchQuery: "deploy",
      matchedThreadKeys: new Set([matchKey("mentioned"), matchKey("notes")]),
      settledShelfExpanded: false,
      now: NOW,
    });
    // The exact title leads even from a collapsed Settled shelf, and keeps its look.
    expect(layout.items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["exact", "slim"],
      ["notes", "card"],
      ["mentioned", "card"],
    ]);
    expect([...layout.contentOnlyThreadKeys]).toEqual([matchKey("mentioned")]);
  });

  it("lists up to five threads similar in meaning last, without repeating a match", () => {
    const similar = ["f", "titled", "unknown", "e", "archived", "mentioned", "d", "c", "b", "a"];
    const layout = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("titled"), title: "Deploy" }),
        makeThread({ id: ThreadId.make("mentioned"), title: "Weekly notes" }),
        makeThread({ id: ThreadId.make("archived"), title: "Old", archivedAt: NOW }),
        ...["a", "b", "c", "d", "e", "f"].map((id) =>
          makeThread({ id: ThreadId.make(id), title: "Release" }),
        ),
      ],
      environmentId: null,
      searchQuery: "deploy",
      matchedThreadKeys: new Set([matchKey("mentioned")]),
      similarThreadKeys: similar.map(matchKey),
      now: NOW,
    });
    expect(layout.items.map((item) => item.thread.id)).toEqual([
      "titled",
      "mentioned",
      "f",
      "e",
      "d",
      "c",
      "b",
    ]);
    expect([...layout.similarThreadKeys]).toEqual(["f", "e", "d", "c", "b"].map(matchKey));
  });
});

describe("getThreadListOrderedSection", () => {
  it("uses each saved order and excludes settled, snoozed, and archived rows", () => {
    const threads = [
      makeThread({ id: ThreadId.make("active-later"), title: "Later", activeOrderKey: "t" }),
      makeThread({ id: ThreadId.make("active-first"), title: "First", activeOrderKey: "f" }),
      makeThread({ id: ThreadId.make("active-new"), title: "New" }),
      makeThread({
        id: ThreadId.make("pinned-later"),
        title: "Pinned later",
        pinnedAt: NOW,
        pinOrderKey: "t",
        activeOrderKey: "f",
      }),
      makeThread({
        id: ThreadId.make("pinned-first"),
        title: "Pinned first",
        pinnedAt: NOW,
        pinOrderKey: "f",
        activeOrderKey: "t",
      }),
      makeThread({ id: ThreadId.make("settled"), title: "Settled", settledOverride: "settled" }),
      makeThread({ id: ThreadId.make("archived"), title: "Archived", archivedAt: NOW }),
      makeThread({
        id: ThreadId.make("snoozed"),
        title: "Snoozed",
        snoozedUntil: "2026-06-03T10:00:00.000Z",
        snoozedAt: NOW,
      }),
      makeThread({
        id: ThreadId.make("pinned-snoozed"),
        title: "Pinned snoozed",
        pinnedAt: NOW,
        snoozedUntil: "2026-06-03T10:00:00.000Z",
        snoozedAt: NOW,
      }),
    ];
    expect(
      getThreadListOrderedSection({ threads, section: "active", now: NOW }).map(
        (thread) => thread.id,
      ),
    ).toEqual(["active-new", "active-first", "active-later"]);
    expect(
      getThreadListOrderedSection({ threads, section: "pinned", now: NOW }).map(
        (thread) => thread.id,
      ),
    ).toEqual(["pinned-first", "pinned-later"]);
  });
});

describe("buildThreadListItems", () => {
  it("keeps settled threads in the tail and filters by search query", () => {
    const { items } = buildThreadListItems({
      threads: [
        makeThread({ id: ThreadId.make("match"), title: "Fix login bug" }),
        makeThread({ id: ThreadId.make("miss"), title: "Greeting" }),
        makeThread({
          id: ThreadId.make("settled"),
          title: "Fix login again",
          settledOverride: "settled",
          settledAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "login",
      now: NOW,
    });

    expect(items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["match", "card"],
      ["settled", "slim"],
    ]);
  });
});

describe("pending mobile thread moves", () => {
  function fixture(section: "active" | "pinned" = "active") {
    const rows = ["a", "b", "c"].map((id, index) =>
      makeThread({
        id: ThreadId.make(id),
        title: id === "a" ? "hidden" : "match",
        createdAt: `2026-06-01T0${3 - index}:00:00.000Z`,
        pinnedAt: section === "pinned" ? `2026-06-01T0${3 - index}:00:00.000Z` : null,
      }),
    );
    const ordered = getThreadListOrderedSection({ threads: rows, section, now: NOW });
    const orderedIds = ordered.map((row) => `${row.environmentId}:${row.id}`);
    const movedId = orderedIds[2]!;
    const assignments = planPinnedReorder({
      orderedIds: orderedIds.toSpliced(2, 1).toSpliced(1, 0, movedId),
      keysById: new Map(orderedIds.map((id) => [id, null])),
      movedId,
    })!;
    const pending = createPendingThreadOrder({
      section,
      ordered,
      movedId,
      direction: "up",
      assignments,
    });
    const update = (current: EnvironmentThreadShell[], assignment: (typeof assignments)[number]) =>
      current.map((row) =>
        `${row.environmentId}:${row.id}` === assignment.id
          ? {
              ...row,
              [section === "pinned" ? "pinOrderKey" : "activeOrderKey"]: assignment.orderKey,
            }
          : row,
      );
    return { rows, assignments, pending, update };
  }

  function layout(
    rows: EnvironmentThreadShell[],
    pendingOrder: PendingThreadOrder | null,
    searchQuery = "",
  ) {
    return buildThreadListItems({
      threads: rows,
      pendingOrder,
      environmentId: null,
      searchQuery,
      now: NOW,
    }).items.map((item) => item.thread.id);
  }

  it.each(["active"] as const)(
    "holds %s order through every intermediate key upsert",
    (section) => {
      const { rows, assignments, pending, update } = fixture(section);
      let current = rows;
      let hold: PendingThreadOrder | null = pending;
      const desired = pending.orderedIds.map((id) => id.split(":")[1]);
      expect(layout(current, hold)).toEqual(desired);
      for (const assignment of assignments) {
        current = update(current, assignment);
        hold = reconcilePendingThreadOrder(
          hold!,
          getThreadListOrderedSection({ threads: current, section, now: NOW }),
        );
        expect(hold).not.toBeNull();
        expect(layout(current, hold)).toEqual(desired);
      }
      expect(reconcilePendingThreadOrder({ ...hold!, commandsComplete: true }, current)).toBeNull();
      expect(layout(current, null)).toEqual(desired);
    },
  );

  it("releases for real section membership and foreign key changes", () => {
    const { rows, pending } = fixture();
    expect(reconcilePendingThreadOrder(pending, rows.slice(1))).toBeNull();
    const newRow = makeThread({ id: ThreadId.make("new"), title: "new" });
    expect(reconcilePendingThreadOrder(pending, [...rows, newRow])).toBeNull();
    expect(
      reconcilePendingThreadOrder(
        pending,
        rows.map((row, index) => (index === 0 ? { ...row, activeOrderKey: "zz" } : row)),
      ),
    ).toBeNull();
    const settled = rows.map((row, index) =>
      index === 0 ? { ...row, settledOverride: "settled" as const } : row,
    );
    expect(layout(settled, pending)).toEqual(layout(settled, null));
  });

  it("moves a pinned group member up past the visible row above it", () => {
    const group = { id: "g", name: "Group" };
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const pinned = { modelSelection, pinnedAt: NOW };
    const rows = [
      makeThread({ ...pinned, id: ThreadId.make("A"), title: "A", group, pinOrderKey: "a" }),
      makeThread({ ...pinned, id: ThreadId.make("C"), title: "C", pinOrderKey: "b" }),
      makeThread({ ...pinned, id: ThreadId.make("B"), title: "B", group, pinOrderKey: "c" }),
    ];
    const ordered = getThreadListOrderedSection({ threads: rows, section: "pinned", now: NOW });
    const movedId = `${environmentId}:B`;
    const assignments = createThreadMovePlanner({
      ordered,
      allThreads: rows,
      section: "pinned",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(movedId, "up")!;
    const pending = createPendingThreadOrder({
      section: "pinned",
      ordered,
      movedId,
      direction: "up",
      assignments,
    });
    const saved = rows.map((row) => ({
      ...row,
      pinOrderKey:
        assignments.find((a) => a.id === `${row.environmentId}:${row.id}`)?.orderKey ??
        row.pinOrderKey,
    }));
    expect(layout(rows, pending)).toEqual(["B", "A", "C"]);
    expect(layout(saved, null)).toEqual(["B", "A", "C"]);
  });

  it("moves an active group member down past a later member, then lists new members below", () => {
    const group = { id: "g", name: "Group" };
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const member = (id: string, minute: number) =>
      makeThread({
        id: ThreadId.make(id),
        title: id,
        group,
        modelSelection,
        createdAt: `2026-06-01T09:0${minute}:00.000Z`,
      });
    const rows = [member("A", 1), member("B", 2), member("C", 3)];
    const ordered = getThreadListOrderedSection({ threads: rows, section: "active", now: NOW });
    const assignments = createThreadMovePlanner({
      ordered,
      allThreads: rows,
      section: "active",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(`${environmentId}:B`, "down")!;
    // The server dates each move, so the move does not drag members created before it.
    const saved = rows.map((row) => {
      const moved = assignments.find((a) => a.id === `${row.environmentId}:${row.id}`);
      return moved ? { ...row, activeOrderKey: moved.orderKey, activeOrderAt: NOW } : row;
    });
    expect(layout(saved, null)).toEqual(["A", "C", "B"]);
    const later = { ...member("D", 4), createdAt: "2026-06-02T01:00:00.000Z" };
    expect(layout([...saved, later], null)).toEqual(["A", "C", "B", "D"]);
  });

  it("lists a thread created after a move to the top of Active above the moved thread", () => {
    const modelSelection = makeRawThreadShell({}).modelSelection;
    const thread = (id: string, createdAt: string) =>
      makeThread({ id: ThreadId.make(id), title: id, modelSelection, createdAt });
    const rows = [thread("A", "2026-06-01T09:00:00.000Z"), thread("B", "2026-06-01T10:00:00.000Z")];
    const ordered = getThreadListOrderedSection({ threads: rows, section: "active", now: NOW });
    const movedAt = "2026-06-01T11:00:00.000Z";
    vi.useFakeTimers();
    vi.setSystemTime(movedAt);
    try {
      const assignments = createThreadMovePlanner({
        ordered,
        allThreads: rows,
        section: "active",
        reorderableEnvironmentIds: new Set([environmentId]),
      })(`${environmentId}:A`, "up")!;
      const saved = rows.map((row) => {
        const moved = assignments.find((a) => a.id === `${row.environmentId}:${row.id}`);
        return moved ? { ...row, activeOrderKey: moved.orderKey, activeOrderAt: movedAt } : row;
      });
      expect(layout(saved, null)).toEqual(["A", "B"]);
      const later = thread("C", "2026-06-01T11:05:00.000Z");
      expect(layout([...saved, later], null)).toEqual(["C", "A", "B"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("thread drag destinations", () => {
  it("moves across multiple rows while keeping hidden anchors in place", () => {
    expect(
      threadOrderAfterMove(["a", "hidden", "b", "c"], "c", {
        targetId: "a",
        placement: "before",
      }),
    ).toEqual(["c", "a", "hidden", "b"]);
    expect(
      threadOrderAfterMove(["a", "hidden", "b", "c"], "a", {
        targetId: "b",
        placement: "after",
      }),
    ).toEqual(["hidden", "b", "a", "c"]);
  });

  it.each(["pinned"] as const)(
    "persists a dropped %s row and holds its order until confirmed",
    (section) => {
      const ordered = ["a", "b", "c", "d"].map((id) =>
        makeThread({
          id: ThreadId.make(id),
          title: id,
          pinnedAt: section === "pinned" ? NOW : null,
        }),
      );
      const ids = ordered.map((row) => `${row.environmentId}:${row.id}`);
      const direction = { targetId: ids[0]!, placement: "before" as const };
      const assignments = createThreadMovePlanner({
        ordered,
        section,
        reorderableEnvironmentIds: new Set([environmentId]),
      })(ids[3]!, direction)!;
      const pending = createPendingThreadOrder({
        section,
        ordered,
        movedId: ids[3]!,
        direction,
        assignments,
      });
      expect(pending.orderedIds).toEqual([ids[3], ids[0], ids[1], ids[2]]);
      const field = section === "pinned" ? "pinOrderKey" : "activeOrderKey";
      const confirmed = ordered.map((row) => ({
        ...row,
        [field]:
          assignments.find((a) => a.id === `${row.environmentId}:${row.id}`)?.orderKey ??
          row[field],
      }));
      expect(
        getThreadListOrderedSection({ threads: confirmed, section, now: NOW }).map(
          (row) => `${row.environmentId}:${row.id}`,
        ),
      ).toEqual(pending.orderedIds);
      expect(
        reconcilePendingThreadOrder({ ...pending, commandsComplete: true }, confirmed),
      ).toBeNull();
    },
  );
});

describe("cross-section thread drops", () => {
  it.each(["pinned"] as const)("inserts into an empty %s section", (section) => {
    const thread = makeThread({ id: ThreadId.make("source"), title: "source" });
    const id = `${thread.environmentId}:${thread.id}`;
    const destination = { section, targetId: null, placement: "before" as const };
    expect(threadOrderAfterMove([], id, destination)).toEqual([id]);
    const plan = createThreadMovePlanner({
      ordered: [],
      allThreads: [thread],
      section,
      reorderableEnvironmentIds: new Set([environmentId]),
    })(id, destination);
    expect(plan).toHaveLength(1);
    expect(plan![0]!.id).toBe(id);
  });
  it("places an incoming row between existing anchors without rewriting them", () => {
    const a = makeThread({ id: ThreadId.make("a"), title: "a", pinOrderKey: "h" });
    const b = makeThread({ id: ThreadId.make("b"), title: "b", pinOrderKey: "z" });
    const source = makeThread({ id: ThreadId.make("source"), title: "source" });
    const id = `${environmentId}:source`;
    const destination = {
      section: "pinned" as const,
      targetId: `${environmentId}:b`,
      placement: "before" as const,
    };
    const plan = createThreadMovePlanner({
      ordered: [a, b],
      allThreads: [a, b, source],
      section: "pinned",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(id, destination);
    expect(plan).toHaveLength(1);
    expect(plan![0]!.orderKey > "h" && plan![0]!.orderKey < "z").toBe(true);
    expect(
      threadOrderAfterMove([`${environmentId}:a`, `${environmentId}:b`], id, destination),
    ).toEqual([`${environmentId}:a`, id, `${environmentId}:b`]);
  });
  it("clears pinning, settlement and snooze when returning a parked thread to Active", () => {
    const thread = makeThread({
      id: ThreadId.make("parked"),
      title: "parked",
      pinnedAt: NOW,
      settledOverride: "settled",
      snoozedAt: NOW,
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    });
    expect(threadDropLifecycle(thread, "active", NOW)).toEqual({
      pin: false,
      unpin: true,
      unsettle: true,
      unsnooze: true,
    });
    expect(threadDropLifecycle(thread, "pinned", NOW)).toEqual({
      pin: true,
      unpin: false,
      unsettle: false,
      unsnooze: false,
    });
  });
});

it("excludes subagents from navigation, search and ordering while retaining user forks", () => {
  const root = makeThread({ id: ThreadId.make("root"), title: "Root" });
  const child = makeThread({
    id: ThreadId.make("child"),
    title: "Child",
    lineage: { parentThreadId: root.id, rootThreadId: root.id, relationshipToParent: "subagent" },
  });
  const fork = makeThread({
    id: ThreadId.make("fork"),
    title: "Fork",
    lineage: { parentThreadId: root.id, rootThreadId: root.id, relationshipToParent: "fork" },
  });
  const threads = [root, child, fork];
  expect(
    buildThreadListItems({ threads, environmentId: null, searchQuery: "", now: NOW }).items.map(
      (item) => item.thread.id,
    ),
  ).toEqual([fork.id, root.id]);
  expect(
    buildThreadListItems({ threads, environmentId: null, searchQuery: "Child", now: NOW }).items,
  ).toEqual([]);
  expect(
    getThreadListOrderedSection({ threads, section: "active", now: NOW }).map(
      (thread) => thread.id,
    ),
  ).toEqual([fork.id, root.id]);
});

describe("thread list search filtering and multi-environment metadata", () => {
  it("excludes remote delegates and departed copies when searching and matches project/environment labels", () => {
    const envBee = EnvironmentId.make("env-bee");
    const listed = makeThread({
      environmentId: envBee,
      id: ThreadId.make("listed"),
      title: "Fix compaction",
    });
    const remoteDelegate = makeThread({
      environmentId: envBee,
      id: ThreadId.make("delegate"),
      title: "Fix compaction",
      delegatedFrom: {
        environmentId,
        threadId: ThreadId.make("parent"),
        title: "Fix compaction",
      },
    });
    const departed = makeThread({
      environmentId: envBee,
      id: ThreadId.make("departed"),
      title: "Fix compaction",
      handoff: {
        handoffId: "h-1",
        state: "departed",
        environmentId,
        label: "Local",
        threadId: ThreadId.make("moved"),
      },
    });

    const layout = buildThreadListItems({
      threads: [listed, remoteDelegate, departed],
      environmentId: null,
      searchQuery: "beebox compaction",
      now: NOW,
      projectTitleByKey: new Map([[`${envBee}:${listed.projectId}`, "t3code"]]),
      environmentLabelById: new Map([
        [environmentId, "MacBook"],
        [envBee, "BeeBox"],
      ]),
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["listed"]);
  });
});

describe("thread multi-select state and bulk action planning", () => {
  it("tracks enter, toggle, select-all, prune, remove, and exit transitions", () => {
    expect(IDLE_THREAD_SELECTION).toEqual({ active: false });
    expect(toggleThreadSelection(IDLE_THREAD_SELECTION, "env:a")).toBe(IDLE_THREAD_SELECTION);
    expect(toggleSelectAllThreads(IDLE_THREAD_SELECTION, ["env:a"])).toBe(IDLE_THREAD_SELECTION);

    const entered = enterThreadSelection("env:a");
    expect(entered.active).toBe(true);
    expect(entered.active ? [...entered.selectedKeys] : []).toEqual(["env:a"]);

    const added = toggleThreadSelection(entered, "env:b");
    expect(added.active ? [...added.selectedKeys].toSorted() : []).toEqual(["env:a", "env:b"]);
    expect(areAllVisibleThreadsSelected(added, ["env:a", "env:b"])).toBe(true);

    const deselected = toggleSelectAllThreads(added, ["env:a", "env:b"]);
    expect(deselected.active).toBe(true);
    expect(deselected.active ? deselected.selectedKeys.size : -1).toBe(0);

    const selectedAll = toggleSelectAllThreads(deselected, ["env:a", "env:b", "env:c"]);
    expect(selectedAll.active ? [...selectedAll.selectedKeys].toSorted() : []).toEqual([
      "env:a",
      "env:b",
      "env:c",
    ]);

    const pruned = pruneThreadSelection(selectedAll, new Set(["env:a", "env:c"]));
    expect(pruned.active ? [...pruned.selectedKeys].toSorted() : []).toEqual(["env:a", "env:c"]);

    // Pruning + deleting the last visible selected thread exits selection instead of leaving 0 visible selected rows.
    const removedWithHiddenLeftover = removeSelectedThreadKeys(
      selectedAll,
      new Set(["env:a", "env:c"]),
      new Set(["env:a", "env:c"]),
    );
    expect(removedWithHiddenLeftover).toEqual({ active: false });

    const deleting = beginThreadSelectionDelete(pruned);
    expect(deleting).toMatchObject({ active: true, phase: "deleting" });
    expect(toggleThreadSelection(deleting, "env:a")).toBe(deleting);
    expect(toggleSelectAllThreads(deleting, ["env:a", "env:c"])).toBe(deleting);

    const cancelled = finishThreadSelectionDelete(deleting, new Set(), new Set(["env:a", "env:c"]));
    expect(cancelled).toMatchObject({ active: true, phase: "selecting" });

    const partial = finishThreadSelectionDelete(
      beginThreadSelectionDelete(pruned),
      new Set(["env:a"]),
      new Set(["env:a", "env:c"]),
    );
    expect(
      partial.active && partial.phase === "selecting" ? [...partial.selectedKeys] : [],
    ).toEqual(["env:c"]);

    const finished = finishThreadSelectionDelete(
      beginThreadSelectionDelete(selectedAll),
      new Set(["env:a", "env:c"]),
      new Set(["env:a", "env:c"]),
    );
    expect(finished).toEqual({ active: false });

    const removed = removeSelectedThreadKeys(pruned, new Set(["env:a", "env:c"]));
    expect(removed).toEqual({ active: false });
    expect(exitThreadSelection()).toEqual({ active: false });
  });

  it("resolves eligible bulk targets and primary/secondary actions across mixed thread states", () => {
    const legacyEnv = EnvironmentId.make("legacy");
    const triageOnlyEnv = EnvironmentId.make("triage-only");
    const readOnlyEnv = EnvironmentId.make("read-only");
    const completedRun = {
      runId: RunId.make("run-done"),
      status: "completed" as const,
      requestedAt: "2026-06-01T23:50:00.000Z",
      startedAt: "2026-06-01T23:50:00.000Z",
      completedAt: "2026-06-01T23:55:00.000Z",
      assistantMessageId: null,
    };

    const active = makeThread({
      id: ThreadId.make("active"),
      title: "Active",
      latestRun: completedRun,
    });
    const settled = makeThread({
      id: ThreadId.make("settled"),
      title: "Settled",
      settledOverride: "settled",
      settledAt: "2026-06-01T23:59:00.000Z",
      latestRun: completedRun,
    });
    const snoozed = makeThread({
      id: ThreadId.make("snoozed"),
      title: "Snoozed",
      snoozedUntil: "2026-06-03T00:00:00.000Z",
    });
    const pinnedWorking = makeThread({
      id: ThreadId.make("pinned-working"),
      title: "Pinned working",
      pinnedAt: "2026-06-01T20:00:00.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-active"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: NOW,
      },
    });
    const queued = makeThread({
      id: ThreadId.make("queued"),
      title: "Queued",
      settledOverride: "settled",
      settledAt: "2026-06-01T23:59:00.000Z",
    });
    const triageOnly = makeThread({
      id: ThreadId.make("triage-only"),
      environmentId: triageOnlyEnv,
      title: "Triage only",
      latestRun: completedRun,
    });
    const readOnly = makeThread({
      id: ThreadId.make("read-only"),
      environmentId: readOnlyEnv,
      title: "Read only",
    });
    const legacy = makeThread({
      id: ThreadId.make("legacy"),
      environmentId: legacyEnv,
      title: "Legacy",
    });

    const supported = new Set([environmentId, triageOnlyEnv, readOnlyEnv]);
    const plan = (threads: ReadonlyArray<EnvironmentThreadShell>) =>
      resolveBulkThreadActions({
        threads,
        now: NOW,
        settlementEnvironmentIds: supported,
        snoozeEnvironmentIds: supported,
        pinningEnvironmentIds: supported,
        titleRegenerationEnvironmentIds: supported,
        canOperateEnvironment: (id) => id === environmentId || id === legacyEnv,
        isTriageAllowed: (id) => id !== readOnlyEnv,
        queuedThreadKeys: new Set([threadSelectionKey(queued)]),
      });

    const allSettled = plan([settled]);
    expect(allSettled.primaryAction).toBe("unsettle");
    expect(allSettled.secondaryAction).toBe("snooze");

    const allSnoozed = plan([snoozed]);
    expect(allSnoozed.primaryAction).toBe("settle");
    expect(allSnoozed.secondaryAction).toBe("unsnooze");

    const allLegacy = plan([legacy]);
    expect(allLegacy.primaryAction).toBe("archive");
    expect(allLegacy.settle).toEqual([]);
    expect(allLegacy.archive.map((thread) => thread.id)).toEqual(["legacy"]);

    const queuedOnly = plan([queued]);
    expect(queuedOnly.settle).toEqual([]);
    expect(queuedOnly.unsettle).toEqual([]);
    expect(queuedOnly.primaryAction).toBeNull();

    const mixed = plan([
      active,
      settled,
      snoozed,
      pinnedWorking,
      queued,
      triageOnly,
      readOnly,
      legacy,
    ]);
    expect(mixed.primaryAction).toBe("settle");
    expect(mixed.secondaryAction).toBe("snooze");
    expect(mixed.settle.map((thread) => thread.id)).toEqual([
      "active",
      "snoozed",
      "pinned-working",
      "triage-only",
    ]);
    expect(mixed.unsettle.map((thread) => thread.id)).toEqual(["settled"]);
    expect(mixed.snooze.map((thread) => thread.id)).toEqual([
      "active",
      "settled",
      "snoozed",
      "pinned-working",
      "queued",
      "triage-only",
    ]);
    expect(mixed.unsnooze.map((thread) => thread.id)).toEqual(["snoozed"]);
    expect(mixed.pin.map((thread) => thread.id)).toEqual([
      "active",
      "settled",
      "snoozed",
      "queued",
    ]);
    expect(mixed.unpin.map((thread) => thread.id)).toEqual(["pinned-working"]);
    expect(mixed.archive.map((thread) => thread.id)).toEqual([
      "active",
      "settled",
      "snoozed",
      "queued",
      "legacy",
    ]);
    expect(mixed.markUnread.map((thread) => thread.id)).toEqual(["active", "settled"]);
    expect(mixed.delete.map((thread) => thread.id)).toEqual([
      "active",
      "settled",
      "snoozed",
      "pinned-working",
      "queued",
      "legacy",
    ]);
  });
});

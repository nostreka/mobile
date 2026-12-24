import { reconcileThreadPullRequestSnapshots } from "@t3tools/client-runtime/state/pull-requests";
import type { PullRequestListLine } from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink, ThreadPullRequestSnapshot } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import {
  needsAttention,
  ownsComputer,
  pullRequestQuestion,
  shownPullRequests,
  worstFirst,
  worstLinesFirst,
} from "./pullRequests";

const READ = "2026-01-01T12:00:00.000Z";
function link(
  number: number,
  snapshot: Partial<ThreadPullRequestSnapshot> | null = {},
  fields: Partial<ThreadPullRequestLink> = {},
) {
  return {
    host: "forge.example",
    repository: "a/b",
    number,
    url: `https://forge.example/a/b/pull/${number}`,
    source: "manual",
    linkedAt: READ,
    stack: null,
    snapshot: snapshot && {
      state: "open",
      title: `Change ${number}`,
      headBranch: "topic",
      baseBranch: "main",
      isDraft: false,
      updatedAt: READ,
      syncedAt: READ,
      ...snapshot,
    },
    ...fields,
  } as ThreadPullRequestLink;
}
const numbers = (links: ReadonlyArray<ThreadPullRequestLink>) => links.map((row) => row.number);

it("marks only an open pull request with a failed check or a conflict, and lists the worst first", () => {
  const links = [
    link(1, { state: "merged", checksState: "failing", mergeability: "conflicting" }),
    link(2, null),
    link(3, { checksState: "passing" }),
    link(4, { checksState: "pending" }),
    link(5, { checksState: "failing", isDraft: true }),
    link(6, { mergeability: "conflicting" }),
    link(7, { rebaseRequired: true }),
    link(8, { state: "closed", checksState: "failing" }),
  ];
  expect(numbers(links.filter(needsAttention))).toEqual([5, 6, 7]);
  expect(numbers(worstFirst(links))).toEqual([5, 6, 7, 4, 3, 1, 2, 8]);
  const lines = links.map((row) => ({
    link: row,
    chainKey: row.number === 1 || row.number === 6 ? "stack" : String(row.number),
  })) as unknown as PullRequestListLine[];
  expect(numbers(worstLinesFirst(lines).map((line) => line.link))).toEqual([
    1, 5, 6, 7, 4, 3, 2, 8,
  ]);
});

it("shows none to a guest, in someone else's thread, or for a dismissed or unsafe link", () => {
  const pullRequests = [
    link(1),
    link(2, {}, { source: "stack-dismissed" }),
    link(3, {}, { url: "javascript:alert(1)" }),
  ];
  expect(numbers(shownPullRequests({ pullRequests }, true))).toEqual([1]);
  expect(shownPullRequests({ pullRequests }, false)).toEqual([]);
  expect(shownPullRequests({ pullRequests, ownerSubject: "someone" }, true)).toEqual([]);
  expect(shownPullRequests({}, true)).toEqual([]);
});

it("treats a computer as someone else's until it is known to be the person's own", () => {
  const people = (selfSubject: string) =>
    AsyncResult.success({ selfSubject, environmentOwnerSubject: "owner" });
  expect(ownsComputer(AsyncResult.initial(true))).toBe(false);
  expect(ownsComputer(AsyncResult.failure(Cause.fail("offline")))).toBe(false);
  expect(ownsComputer(people("guest"))).toBe(false);
  expect(ownsComputer(people("owner"))).toBe(true);
  // A lost connection keeps the last answer.
  const lost = AsyncResult.failure(Cause.fail("offline"), {
    previousSuccess: Option.some(people("owner")),
  });
  expect(ownsComputer(lost)).toBe(true);
});

it("asks for the current state, not for the computer's last answer", () => {
  expect(pullRequestQuestion(link(1), null)).toEqual({
    projectId: "seszat:host-pull-requests",
    host: "forge.example",
    repository: "a/b",
    number: 1,
    allowStale: false,
  });
});

it("keeps the later read when checks finish, and never brings back an older failure", () => {
  const at = Date.parse(READ);
  const answer = {
    state: "open",
    title: "Change 1",
    updatedAt: READ,
    checksState: "passing",
  } as const;
  const read = (saved: ThreadPullRequestLink, observedAt: number) =>
    reconcileThreadPullRequestSnapshots([saved], () => ({
      ...answer,
      headBranch: "topic",
      baseBranch: "main",
      observedAt,
    }))[0]!.snapshot;
  const failing = link(1, { checksState: "failing" });
  expect(read(failing, at + 1000)).toMatchObject({
    checksState: "passing",
    syncedAt: "2026-01-01T12:00:01.000Z",
  });
  expect(read(failing, at - 1000)).toMatchObject({ checksState: "failing", syncedAt: READ });
  expect(read(link(1, null), at)).toMatchObject({ checksState: "passing", syncedAt: READ });
});

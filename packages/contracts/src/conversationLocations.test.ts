import * as Exit from "effect/Exit";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";

import { AuthFilesystemWriteScope, AuthOrchestrationOperateScope } from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { WS_METHODS, WsSeszatRpcGroup } from "./rpc.ts";

// Clients decode Seszat's answers inside the RPC's Exit, as the JSON serialization does.
const exitDecoder = (tag: string) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(Rpc.exitSchema(WsSeszatRpcGroup.requests.get(tag)!)));
const decodeLocationsExit = exitDecoder(WS_METHODS.conversationLocationsRead);
const decodeChangesExit = exitDecoder(WS_METHODS.reviewGetConversationChanges);
const decodeRangeDiffExit = exitDecoder(WS_METHODS.reviewGetConversationRangeDiff);

const successValue = (decode: (input: unknown) => Exit.Exit<unknown, unknown>, value: unknown) => {
  const exit = decode({ _tag: "Success", value });
  if (!Exit.isSuccess(exit)) throw new Error("expected a successful exit");
  return exit.value;
};

const repository = {
  canonicalKey: "github.com/nostreka/mobile",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/nostreka/mobile.git",
  },
  rootPath: "/srv/worktrees/mobile-a",
  displayName: "nostreka/mobile",
  provider: "github",
  owner: "nostreka",
  name: "mobile",
};

// Shapes captured from a Seszat 1.2.13 host, with paths and identifiers replaced.
const LOCATIONS_READ = {
  threadId: "thread-1",
  attachments: [
    {
      attachment: {
        id: "inherit:thread-1:command:location:prepare-mobile",
        threadId: "thread-1",
        locationId: "location:6fcdd592-206d-489b-982f-f2ddbad27b4b",
        role: "working",
        projectId: null,
        baselineId: null,
        worktreePath: "/srv/worktrees/mobile-a",
        attachedAt: "2026-12-18T07:30:04.272Z",
        detachedAt: null,
      },
      location: {
        id: "location:6fcdd592-206d-489b-982f-f2ddbad27b4b",
        environmentId: "e2e7b098-9907-4300-ba9e-4bb14fa85924",
        cwd: "/srv/worktrees/mobile-a",
        directoryIdentity: "64769:4516600:1797578890212",
        kind: "git-worktree",
        gitDirectory: "/srv/repos/mobile/.git/worktrees/mobile-a",
        gitCommonDirectory: "/srv/repos/mobile/.git",
        gitCommonDirectoryIdentity: "64769:2399381:1797568033405",
        registeredAt: "2026-12-18T07:28:15.344Z",
      },
      repository,
      branch: "feat/slice1b-contracts-tet-locations",
    },
  ],
  desiredRevision: 2,
  appliedRevision: 1,
  operations: [
    {
      commandId: "command:location:prepare-seszat",
      threadId: "thread-1",
      change: {
        type: "prepare",
        source: { type: "path", cwd: "/srv/repos/seszat" },
        branch: "feat/locations",
      },
      requestedAt: "2026-12-18T07:31:00.000Z",
      status: "preparing",
      preparation: null,
      revision: 2,
      attachmentId: null,
      sourceRunId: "run-1",
      continuationRunId: null,
      error: null,
    },
  ],
};

const CONVERSATION_CHANGES = {
  threadId: "thread-1",
  generatedAt: "2026-12-18T07:40:00.000Z",
  repositories: [
    {
      id: "github.com/nostreka/mobile",
      name: "nostreka/mobile",
      repository,
      locations: [
        {
          threadId: "thread-1",
          origin: "conversation",
          locationId: "location:6fcdd592-206d-489b-982f-f2ddbad27b4b",
          cwd: "/srv/worktrees/mobile-a",
          kind: "git-worktree",
          availability: "live",
          branch: "feat/slice1b-contracts-tet-locations",
          // Older hosts omit hasCoverageGaps.
          coverage: {
            locationId: "location:6fcdd592-206d-489b-982f-f2ddbad27b4b",
            state: "ready",
            checkedAt: "2026-12-18T07:39:58.000Z",
            error: null,
          },
          ranges: [
            {
              id: "range-1",
              kind: "committed",
              title: "2 commits on feat/slice1b-contracts-tet-locations",
              fromCommit: "003fa6deed0000000000000000000000000000aa",
              toCommit: "1111111111111111111111111111111111111111",
              observedAt: "2026-12-18T07:39:58.000Z",
              commitCount: 2,
              mergeCount: 0,
              integration: {
                targetRef: "refs/remotes/origin/main",
                targetCommit: "003fa6deed0000000000000000000000000000aa",
                integrated: false,
              },
              includedIn: null,
              delivery: {
                threadId: "thread-1",
                repository: "nostreka/mobile",
                number: 4,
                url: "https://github.com/nostreka/mobile/pull/4",
                state: "open",
                headCommit: "1111111111111111111111111111111111111111",
                baseCommit: null,
                mergeStrategy: null,
                targetHeadCommit: null,
                mergeCommit: null,
              },
            },
          ],
        },
      ],
      unmatchedDeliveries: [],
    },
  ],
  limits: ["GitHub could not be queried for nostreka/seszat."],
};

const RANGE_DIFF = {
  diff: "diff --git a/packages/contracts/src/review.ts b/packages/contracts/src/review.ts\n",
  diffHash: "sha256:abc",
  truncated: false,
  files: [
    {
      path: "packages/contracts/src/review.ts",
      previousPath: null,
      changeType: "change",
      additions: 120,
      deletions: 3,
    },
  ],
};

describe("Seszat conversation location wire", () => {
  it("decodes conversationLocations.read, getConversationChanges and getConversationRangeDiff", () => {
    const locations = successValue(decodeLocationsExit, LOCATIONS_READ);
    expect(locations).toMatchObject({
      appliedRevision: 1,
      operations: [{ status: "preparing", change: { type: "prepare" } }],
    });

    const managedReference = {
      commitSha: "1111111111111111111111111111111111111111",
      branch: "main",
      checkedAt: "2026-12-27T10:00:00.000Z",
      offline: true,
      extraFiles: true,
    };
    const [entry] = LOCATIONS_READ.attachments;
    const [operation] = LOCATIONS_READ.operations;
    const managed = {
      ...LOCATIONS_READ,
      attachments: [
        { ...entry, attachment: { ...entry!.attachment, role: "reference", managedReference } },
      ],
      operations: [
        {
          ...operation,
          change: {
            type: "attach",
            role: "reference",
            source: {
              type: "path",
              cwd: "/srv/stores/mobile",
              managedRepository: "https://github.com/nostreka/mobile",
            },
          },
          preparation: {
            cwd: "/srv/views/mobile-a",
            worktreePath: null,
            branch: null,
            baseCommit: managedReference.commitSha,
            managedReference,
          },
        },
      ],
    };
    expect(successValue(decodeLocationsExit, managed)).toMatchObject({
      attachments: [{ attachment: { managedReference } }],
      operations: [
        {
          change: { source: { managedRepository: "https://github.com/nostreka/mobile" } },
          preparation: { managedReference },
        },
      ],
    });

    const changes = successValue(decodeChangesExit, CONVERSATION_CHANGES);
    expect(changes).toMatchObject({
      repositories: [{ locations: [{ coverage: { hasCoverageGaps: false } }] }],
    });

    expect(successValue(decodeRangeDiffExit, RANGE_DIFF)).toEqual(RANGE_DIFF);
  });

  it("requires orchestration:operate for prepare by sourceLocationId and retry, and filesystem:write otherwise", () => {
    expect(clientRpcRequiredScopes(WS_METHODS.conversationLocationsChange, undefined)).toEqual([
      AuthFilesystemWriteScope,
    ]);
    expect(
      clientRpcRequiredScopes(WS_METHODS.conversationLocationsChange, {
        change: { type: "attach", source: { type: "path", cwd: "/tmp/repo" }, role: "working" },
      }),
    ).toEqual([AuthFilesystemWriteScope]);
    expect(
      clientRpcRequiredScopes(WS_METHODS.conversationLocationsChange, {
        change: { type: "prepare", source: { type: "path", cwd: "/tmp/repo" } },
      }),
    ).toEqual([AuthFilesystemWriteScope]);
    expect(
      clientRpcRequiredScopes(WS_METHODS.conversationLocationsChange, {
        change: { type: "prepare", sourceLocationId: "loc-1" },
      }),
    ).toEqual([AuthOrchestrationOperateScope]);
    expect(clientRpcRequiredScopes(WS_METHODS.conversationLocationsRetry, undefined)).toEqual([
      AuthOrchestrationOperateScope,
    ]);
  });
});

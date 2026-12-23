import { expect, it } from "vite-plus/test";

import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

// A phone over Connect could not refuse a link request; an answer that makes a link must stay strict.
it("asks less for declining a link request than for making the link", () => {
  const scopes = (answer?: unknown) =>
    clientRpcRequiredScopes(
      WS_METHODS.peerLinksAnswerRequest,
      answer === undefined ? undefined : { threadId: "thread", turnItemId: "item", answer },
    );
  expect(scopes({ type: "decline" })).toEqual(["orchestration:operate"]);
  expect(scopes({ type: "use-existing", environmentId: "box" })).toEqual(["orchestration:operate"]);
  const link = { type: "link", urls: ["https://box"], access: "read-only", pairingCode: "code" };
  for (const answer of [undefined, link, { type: "later" }, "decline"])
    expect(scopes(answer)).toEqual(["access:write"]);
});

// The guard once refused every check, so the phone could never offer Stop.
it("lets a query check a background command, but guards stopping it", () => {
  const scopes = (action: string) =>
    clientRpcRequiredScopes(ORCHESTRATION_V2_WS_METHODS.backgroundCommand, {
      threadId: "thread",
      runId: "run",
      taskId: "task",
      action,
    });
  expect(scopes("inspect")).toEqual([]);
  expect(scopes("stop")).toEqual(["orchestration:operate"]);
});

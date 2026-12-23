import { expect, it } from "vite-plus/test";

import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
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

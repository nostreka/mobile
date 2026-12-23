import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const { written, removed } = vi.hoisted(() => ({
  written: { current: "", fails: false },
  removed: [] as string[],
}));
const attachment = (id: string) => ({
  id,
  kind: "file",
  path: `composer-attachments/${id}`,
  name: `${id}.pdf`,
  mimeType: "application/pdf",
  sizeBytes: 1,
  width: 0,
  height: 0,
  thumbnailPath: "",
});
const files = (id: string) => ({ environmentId: "env", attachments: [attachment(id)] });

vi.mock("../platform/native.ts", () => ({
  t3Platform: () => ({
    readCacheFile: async () =>
      JSON.stringify({
        version: 1,
        drafts: {
          "env:idle~queued-edit~run-1": {
            text: "Unsaved edit [notes.txt](t3-context://v1/file/att-1)",
          },
          "env:typing": { text: "Unsent draft" },
          "env:typing~queued-edit~run-2": { text: "Other unsaved edit", files: files("dropped") },
          "env:file-only": {
            text: "",
            files: files("kept"),
            unconfirmedMessageId: "message-1",
          },
          "env:file-edit~queued-edit~run-3": { text: "", files: files("returned") },
          "env:file-only~queued-edit~run-4": { text: "Edit", files: files("late") },
        },
      }),
    writeCacheFile: async (_path: string, contents: string) => {
      if (written.fails) throw new Error("disk full");
      written.current = contents;
    },
    removeCacheFiles: async (path: string) => {
      removed.push(path);
    },
  }),
}));
vi.mock("./registry.ts", () => ({ appAtomRegistry: AtomRegistry.make() }));

const {
  addComposerDraftRecord,
  attachmentDraftsAtom,
  clearComposerDraft,
  composerDraftContext,
  flushComposerDrafts,
  readComposerDraft,
  restoreComposerDraft,
  setAttachmentDraft,
  setComposerDraftText,
  setUnconfirmedMessage,
  waitForComposerDraftsLoaded,
} = await import("./composerDrafts.ts");
const { appAtomRegistry } = await import("./registry.ts");
const heldFiles = (key: string) =>
  (appAtomRegistry.get(attachmentDraftsAtom)[key]?.attachments ?? []).map(({ id }) => id);

const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

it("sends the renamed thread's record for a chip written before the rename", () => {
  const before = threadContextRecord(ref, "Old title");
  addComposerDraftRecord("renamed", before);
  const text = `see ${formatComposerContextReference(before)}`;

  const after = threadContextRecord(ref, "New title");
  addComposerDraftRecord("renamed", after);

  expect(composerDraftContext("renamed", text)).toEqual([after]);
});

it("does not send a record whose chip sits inside a fenced code block", () => {
  const record = threadContextRecord(ref, "Title");
  addComposerDraftRecord("fenced", record);
  const text = `\`\`\`\n${formatComposerContextReference(record)}\n\`\`\``;

  expect(composerDraftContext("fenced", text)).toEqual([]);
});

it("keeps the follow-up typed while a failed send was pending", () => {
  setComposerDraftText("pending", "Check the build");
  clearComposerDraft("pending");
  setComposerDraftText("pending", "Also check the logs");

  restoreComposerDraft("pending", "Check the build", []);

  expect(readComposerDraft("pending").text).toBe("Check the build\n\nAlso check the logs");
});

it("returns an edit left open at quit to its thread's composer only when that is empty", async () => {
  await waitForComposerDraftsLoaded();

  // The queued message keeps its attachment, so its chip stays behind.
  expect(readComposerDraft("env:idle").text).toBe("Unsaved edit ");
  expect(readComposerDraft("env:idle~queued-edit~run-1").text).toBe("");
  expect(readComposerDraft("env:typing").text).toBe("Unsent draft");
  expect(readComposerDraft("env:typing~queued-edit~run-2").text).toBe("");
});

it("brings a draft's files back after a restart, a file-only one too", async () => {
  await waitForComposerDraftsLoaded();

  expect(heldFiles("env:file-only")).toEqual(["kept"]);
  // A queued message's edit ends with the app; what was added to it follows its text.
  expect(heldFiles("env:file-edit")).toEqual(["returned"]);
  expect(heldFiles("env:file-edit~queued-edit~run-3")).toEqual([]);
  expect(readComposerDraft("env:file-only").text).toBe("");
  expect(removed.sort()).toEqual(["composer-attachments/dropped", "composer-attachments/late"]);
});

it("saves a file-only draft, and says when it could not", async () => {
  const environmentId = EnvironmentId.make("env");
  const held = { ...attachment("new"), kind: "file" as const };
  setAttachmentDraft("env:new", { environmentId, attachments: [held] });
  await flushComposerDrafts();
  expect(JSON.parse(written.current).drafts["env:new"]).toEqual({ text: "", files: files("new") });

  written.fails = true;
  await expect(flushComposerDrafts()).rejects.toThrow("disk full");
  written.fails = false;

  setAttachmentDraft("env:new", { environmentId, attachments: [] });
  await flushComposerDrafts();
  expect(JSON.parse(written.current).drafts["env:new"]).toBeUndefined();
});

it("remembers an unconfirmed message until its draft is discarded or it arrives", async () => {
  await waitForComposerDraftsLoaded();
  const unconfirmed = (key: string) => readComposerDraft(key).unconfirmedMessageId;
  const environmentId = EnvironmentId.make("env");
  expect(unconfirmed("env:file-only")).toBe("message-1");
  // The files still wait to be sent, so losing the words is not discarding the draft.
  setComposerDraftText("env:file-only", "words");
  setComposerDraftText("env:file-only", "");
  expect(unconfirmed("env:file-only")).toBe("message-1");
  setAttachmentDraft("env:file-only", { environmentId, attachments: [] });
  expect(unconfirmed("env:file-only")).toBeUndefined();

  setComposerDraftText("env:lost", "Check the build");
  setUnconfirmedMessage("env:lost", "message-2");
  setComposerDraftText("env:lost", "Check the build again");
  await flushComposerDrafts();
  expect(JSON.parse(written.current).drafts["env:lost"].unconfirmedMessageId).toBe("message-2");
  setUnconfirmedMessage("env:lost", null);
  await flushComposerDrafts();
  expect(JSON.parse(written.current).drafts["env:lost"]).toEqual({ text: "Check the build again" });

  setUnconfirmedMessage("env:lost", "message-2");
  clearComposerDraft("env:lost");
  expect(unconfirmed("env:lost")).toBeUndefined();
});

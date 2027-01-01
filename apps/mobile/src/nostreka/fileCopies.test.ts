import { expect, it } from "vite-plus/test";
import { copyOf, type FileCopy } from "./fileCopies";
import { folderEntry } from "./spaceCollection";

const file = (itemId: string, revisionId: string) =>
  folderEntry("personal", {
    kind: "file",
    name: "Umowa.docx",
    path: `Dom/${itemId}.docx`,
    size: 1,
    mtimeMs: 0,
    mime: "",
    itemId,
    revisionId,
  });

it("tells an edited copy from an untouched one and from an ordinary file", () => {
  const copies: readonly FileCopy[] = [{ itemId: "copy", revisionId: "as-saved" }];
  expect(copyOf(copies, file("copy", "as-saved"))?.changed).toBe(false);
  expect(copyOf(copies, file("copy", "edited-in-word"))?.changed).toBe(true);
  expect(copyOf(copies, file("other", "as-saved"))).toBeNull();
});

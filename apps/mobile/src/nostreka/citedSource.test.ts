import { describe, expect, it } from "vite-plus/test";
import { citationOf } from "./citedSource";

describe("citationOf", () => {
  it("names the document, the version that was read and the line", () => {
    expect(citationOf("nostreka://document/kata-01a/item-1/rev-1#L12")).toEqual({
      space: "kata-01a",
      itemId: "item-1",
      revisionId: "rev-1",
      line: 12,
    });
    expect(citationOf("nostreka://document/personal/item-1/rev-1")).toEqual({
      space: "personal",
      itemId: "item-1",
      revisionId: "rev-1",
    });
  });

  it("refuses anything that does not pin a version", () => {
    for (const href of [
      "nostreka://document/personal/item-1",
      "nostreka://document/personal/item-1/rev-1/more",
      "nostreka://document/personal/item-1/rev-1#L0",
      "nostreka://document/personal/item-1/rev-1#top",
      "nostreka://task/01MAPQ765GMS9NPPZQF4244Q4B",
      "https://example.org/nostreka://document/personal/item-1/rev-1",
    ])
      expect(citationOf(href), href).toBeNull();
  });
});

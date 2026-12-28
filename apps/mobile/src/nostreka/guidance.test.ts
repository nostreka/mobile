import { describe, expect, it } from "vite-plus/test";
import { audienceOf, previewEntries, shortDigest, type GuidanceSnapshot } from "./guidance";

describe("mobile guidance helpers", () => {
  it("formats shortDigest and audienceOf cleanly", () => {
    expect(shortDigest("sha256:5246968176bda727")).toBe("52469681");
    expect(shortDigest(null)).toBe("");
    expect(audienceOf("all")).toBe("all");
    expect(audienceOf({ tet: "always", work: "skill" })).toBe("all");
    expect(audienceOf({ work: "always" })).toBe("work");
    expect(audienceOf({ tet: "skill" })).toBe("tet");
  });

  it("maps Tet and Work previews with managed provenance", () => {
    const snapshot: GuidanceSnapshot = {
      revision: 5,
      preview: JSON.stringify({
        instructions: [{ name: "household", instructions: "Managed body" }],
        skills: [{ name: "compare", purpose: "Built-in compare" }],
      }),
      entries: [
        {
          id: "m1",
          revision: 5,
          kind: "instruction",
          name: "household",
          purpose: "Household",
          instructions: "Managed body",
          enabled: true,
          source: "managed",
          sourceKind: "managed",
          forRoles: { tet: "always", work: "skill" },
        },
      ],
      tetWhy: {
        m1: {
          sourceKind: "managed",
          source: "managed",
          role: "tet",
          deliveryMode: "always",
        },
      },
      workPreview: {
        rules: "",
        skills: [{ name: "household", purpose: "Household" }],
        activeIds: ["m1"],
        entries: [
          {
            id: "m1",
            revision: 5,
            kind: "instruction",
            name: "household",
            purpose: "Household",
            instructions: "Managed body",
            enabled: true,
            source: "managed",
            sourceKind: "managed",
            forRoles: { tet: "always", work: "skill" },
          },
        ],
        why: {
          m1: {
            sourceKind: "managed",
            source: "managed",
            role: "work",
            deliveryMode: "skill",
            matchedHostName: "Etna",
          },
        },
      },
    };

    const tetRows = previewEntries(snapshot, true);
    expect(tetRows).toHaveLength(2);
    expect(tetRows[0]?.name).toBe("household");
    expect(tetRows[0]?.why?.sourceKind).toBe("managed");
    expect(tetRows[1]?.name).toBe("compare");
    expect(tetRows[1]?.why?.sourceKind).toBe("bundled");

    const workRows = previewEntries(snapshot, false);
    expect(workRows).toHaveLength(1);
    expect(workRows[0]?.name).toBe("household");
    expect(workRows[0]?.purpose).toBe("Household");
    expect(workRows[0]?.instructions).toBeUndefined();
    expect(workRows[0]?.why?.matchedHostName).toBe("Etna");
  });
});

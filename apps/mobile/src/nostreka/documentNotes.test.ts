import { describe, expect, it } from "vite-plus/test";
import { parseCheckBlock, parseSourcesBlock, splitDocumentNotes } from "./documentNotes";

const RESTART = `27 grudnia po restarcie wróciły cztery karty. Niezapisany tekst przepadł.

Niepewne: Próba nie potwierdza, że każda kolejna wersja zainstaluje się poprawnie.

Przebieg:
1. Otwarto cztery karty i wpisano tekst bez zapisywania.
2. Zainstalowano aktualizację i uruchomiono przeglądarkę ponownie.

Źródła:
- \`nostreka/nostreka\`, \`updates/\`: jak powstaje i trafia do ludzi aktualizacja
- [Notatka z próby](proba-aktualizacji.md): pełny zapis obserwacji

Wersje:
- browser-0.1a48 (commit 7c2598dc)`;

const RESTART_NOTE = {
  result: "27 grudnia po restarcie wróciły cztery karty. Niezapisany tekst przepadł.",
  uncertain: "Próba nie potwierdza, że każda kolejna wersja zainstaluje się poprawnie.",
  steps:
    "1. Otwarto cztery karty i wpisano tekst bez zapisywania.\n2. Zainstalowano aktualizację i uruchomiono przeglądarkę ponownie.",
  sources:
    "- `nostreka/nostreka`, `updates/`: jak powstaje i trafia do ludzi aktualizacja\n- [Notatka z próby](proba-aktualizacji.md): pełny zapis obserwacji",
  versions: "- browser-0.1a48 (commit 7c2598dc)",
};

describe("parseCheckBlock", () => {
  it("reads every section of the browser restart check", () => {
    expect(parseCheckBlock(RESTART)).toEqual(RESTART_NOTE);
  });

  it("needs a result, and nothing else", () => {
    expect(parseCheckBlock("Uncertain: nothing checked")).toBeNull();
    expect(parseCheckBlock("Checked offline mode.\nNote: on desktop.")).toEqual({
      result: "Checked offline mode.\nNote: on desktop.",
      uncertain: null,
      steps: null,
      sources: null,
      versions: null,
    });
  });
});

it("counts top-level sources, or paragraphs without a list", () => {
  expect(parseSourcesBlock("- one\n  - part of one\n2) two")?.count).toBe(2);
  expect(parseSourcesBlock("One source.\n\nAnother\nsource.")?.count).toBe(2);
  expect(parseSourcesBlock("  \n")).toBeNull();
});

describe("splitDocumentNotes", () => {
  it("leaves a document without notes whole", () => {
    const plain = "# Title\n\nText with a [link][a].\n\n```js\ncheck();\n```\n\n[a]: other.md\n";
    expect(splitDocumentNotes(plain)).toEqual([{ kind: "markdown", offset: 0, markdown: plain }]);
    // Without a result, and inside another block, it stays code.
    for (const code of [
      "```check\nUncertain: all of it\n```",
      "- item\n\n  ```check\n  Done.\n  ```",
      "````md\n```check\nDone.\n```\n````",
    ])
      expect(splitDocumentNotes(code)).toEqual([{ kind: "markdown", offset: 0, markdown: code }]);
  });

  it("keeps reference links working on both sides of a note", () => {
    const before = "\uFEFFSee [the plan][plan].\n\n";
    const after = "\n\nMore in [the notes][notes].\n\n[plan]: plan.md\n[notes]: notes.md\n";
    const segments = splitDocumentNotes(
      `${before}\`\`\`check\n${RESTART}\n\`\`\`${after}\n~~~sources\n- one\n~~~\n`,
    );
    expect(segments.map(({ kind }) => kind)).toEqual(["markdown", "check", "markdown", "sources"]);
    const [first, check, second] = segments;
    expect(first).toMatchObject({
      markdown: "See [the plan][plan].\n\n\n\n[plan]: plan.md\n[notes]: notes.md\n",
    });
    expect(check).toMatchObject({ check: RESTART_NOTE });
    expect(second).toMatchObject({ markdown: expect.stringMatching(/^\n\nMore in \[the notes\]/) });
  });
});

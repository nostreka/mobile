import { describe, expect, it, vi } from "vite-plus/test";
import {
  annotateTaskLinks,
  createTaskLinkStore,
  extractTaskLinkUids,
  TASK_LINK_FRESH_MS,
  taskUid,
  type ResolvedTaskLink,
} from "./messageTaskLinks";

const UID_A = "01MAPQ765GMS9NPPZQF4244Q4B";
const UID_B = "01MAPT7Q6CKNV5H3KJVY4RDDW0";
const UID_C = "01MAPV9X2DLPW6J4MKWZ5SEEX1";

describe("taskUid", () => {
  it("matches strict nostreka://task/<uid> and work.nostreka.dev/kata?issue=<uid> links", () => {
    expect(taskUid(`nostreka://task/${UID_A}`)).toBe(UID_A);
    expect(taskUid(`NOSTREKA://TASK/${UID_A.toLowerCase()}`)).toBe(UID_A.toLowerCase());
    expect(taskUid(`https://work.nostreka.dev/kata?issue=${UID_A}`)).toBe(UID_A);
    expect(taskUid(`https://work.nostreka.dev/kata?space=nostreka&issue=${UID_B}&tab=1`)).toBe(
      UID_B,
    );
  });

  it("rejects malformed, wrong-length, non-https, credentialed, or wrong-host links", () => {
    const shortUid = UID_A.slice(0, 25);
    const longUid = `${UID_A}X`;
    const badCharUid = `${UID_A.slice(0, 25)}_`;
    for (const href of [
      "",
      `nostreka://task/${shortUid}`,
      `nostreka://task/${longUid}`,
      `nostreka://task/${badCharUid}`,
      `nostreka://task/${UID_A}/extra`,
      `nostreka://task/${UID_A}?x=1`,
      `nostreka://task/${UID_A}#top`,
      `http://work.nostreka.dev/kata?issue=${UID_A}`,
      `https://work.nostreka.dev/kata/?issue=${UID_A}`,
      `https://work.nostreka.dev/other?issue=${UID_A}`,
      `https://evil.nostreka.dev/kata?issue=${UID_A}`,
      `https://work.nostreka.dev:8443/kata?issue=${UID_A}`,
      `https://user:pass@work.nostreka.dev/kata?issue=${UID_A}`,
      `https://user@work.nostreka.dev/kata?issue=${UID_A}`,
      `https://work.nostreka.dev/kata?issue=${shortUid}`,
      `https://work.nostreka.dev/kata?issue=${longUid}`,
      `https://work.nostreka.dev/kata?issue=${badCharUid}`,
      `https://work.nostreka.dev/kata`,
    ]) {
      expect(taskUid(href), href).toBeUndefined();
    }
  });
});

describe("extractTaskLinkUids", () => {
  it("extracts unique task UIDs in order and ignores code blocks and code spans", () => {
    const markdown = [
      `Check [Fix login](nostreka://task/${UID_A}) and`,
      `also https://work.nostreka.dev/kata?issue=${UID_B}.`,
      `Repeated [again](nostreka://task/${UID_A}).`,
      `Inline \`nostreka://task/01ZZZZZZZZZZZZZZZZZZZZZZZZ\``,
      "```",
      "nostreka://task/01YYYYYYYYYYYYYYYYYYYYYYYY",
      "```",
    ].join("\n");
    expect(extractTaskLinkUids(markdown)).toEqual([UID_A, UID_B]);
  });
});

describe("annotateTaskLinks", () => {
  const stages: Record<string, string> = {
    [UID_A]: "In progress",
    [UID_B]: "In review",
  };
  const labelFor = (uid: string) => stages[uid];

  it("inserts labels for several links on one line", () => {
    const input = `Check [First](nostreka://task/${UID_A}) and [Second](https://work.nostreka.dev/kata?issue=${UID_B}) today.`;
    expect(annotateTaskLinks(input, labelFor)).toBe(
      `Check [First](nostreka://task/${UID_A}) · **In progress** and [Second](https://work.nostreka.dev/kata?issue=${UID_B}) · **In review** today.`,
    );
  });

  it("places the label before a trailing period at the end of a sentence", () => {
    expect(annotateTaskLinks(`Done with [Fix login](nostreka://task/${UID_A}).`, labelFor)).toBe(
      `Done with [Fix login](nostreka://task/${UID_A}) · **In progress**.`,
    );
    expect(annotateTaskLinks(`See https://work.nostreka.dev/kata?issue=${UID_B}.`, labelFor)).toBe(
      `See https://work.nostreka.dev/kata?issue=${UID_B} · **In review**.`,
    );
  });

  it("annotates task links inside lists", () => {
    const input = [
      `- [First task](nostreka://task/${UID_A})`,
      `- [Second task](https://work.nostreka.dev/kata?issue=${UID_B}) — waiting on CI`,
    ].join("\n");
    expect(annotateTaskLinks(input, labelFor)).toBe(
      [
        `- [First task](nostreka://task/${UID_A}) · **In progress**`,
        `- [Second task](https://work.nostreka.dev/kata?issue=${UID_B}) · **In review** — waiting on CI`,
      ].join("\n"),
    );
  });

  it("leaves links inside code spans and fenced code blocks untouched", () => {
    const input = [
      `Inline \`[Fix](nostreka://task/${UID_A})\` and \`\`nostreka://task/${UID_B}\`\`.`,
      "```md",
      `[Fix](nostreka://task/${UID_A})`,
      "```",
      "~~~",
      `https://work.nostreka.dev/kata?issue=${UID_B}`,
      "~~~",
      `Real [Fix](nostreka://task/${UID_A}).`,
    ].join("\n");
    expect(annotateTaskLinks(input, labelFor)).toBe(
      [
        `Inline \`[Fix](nostreka://task/${UID_A})\` and \`\`nostreka://task/${UID_B}\`\`.`,
        "```md",
        `[Fix](nostreka://task/${UID_A})`,
        "```",
        "~~~",
        `https://work.nostreka.dev/kata?issue=${UID_B}`,
        "~~~",
        `Real [Fix](nostreka://task/${UID_A}) · **In progress**.`,
      ].join("\n"),
    );
  });

  it("handles link titles containing brackets", () => {
    expect(
      annotateTaskLinks(`Look at [Fix [iOS] crash](nostreka://task/${UID_A}).`, labelFor),
    ).toBe(`Look at [Fix [iOS] crash](nostreka://task/${UID_A}) · **In progress**.`);
    expect(
      annotateTaskLinks(`Look at [Fix \\[iOS\\] crash](nostreka://task/${UID_A}).`, labelFor),
    ).toBe(`Look at [Fix \\[iOS\\] crash](nostreka://task/${UID_A}) · **In progress**.`);
  });

  it("leaves tasks without a known stage unchanged", () => {
    const input = `Check [Unknown](nostreka://task/${UID_C}) and [Known](nostreka://task/${UID_A}).`;
    expect(annotateTaskLinks(input, labelFor)).toBe(
      `Check [Unknown](nostreka://task/${UID_C}) and [Known](nostreka://task/${UID_A}) · **In progress**.`,
    );
    const onlyUnknown = `Check [Unknown](nostreka://task/${UID_C}).`;
    expect(annotateTaskLinks(onlyUnknown, labelFor)).toBe(onlyUnknown);
  });
});

describe("createTaskLinkStore", () => {
  it("shares in-flight and fresh reads, and refreshes only after 30 seconds", async () => {
    let clock = 1_000;
    let resolveFirst!: (value: ResolvedTaskLink) => void;
    const resolveTask = vi
      .fn<(params: { readonly uid: string }) => Promise<ResolvedTaskLink>>()
      .mockImplementationOnce(
        () =>
          new Promise<ResolvedTaskLink>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({
        spaceId: "nostreka",
        issue: "wygt",
        stage: "review",
      });

    const store = createTaskLinkStore({ resolveTask, now: () => clock });
    const first = store.read(UID_A);
    const second = store.read(UID_A);
    expect(resolveTask).toHaveBeenCalledTimes(1);

    resolveFirst({ spaceId: "nostreka", issue: "wygt", stage: "working" });
    expect(await first).toMatchObject({ stage: "working" });
    expect(await second).toMatchObject({ stage: "working" });

    // Still fresh at 29.999s.
    clock += TASK_LINK_FRESH_MS - 1;
    await store.read(UID_A);
    expect(resolveTask).toHaveBeenCalledTimes(1);

    // Older than 30s refreshes.
    clock += 1;
    await store.read(UID_A);
    expect(resolveTask).toHaveBeenCalledTimes(2);
    expect(store.get(UID_A)?.stage).toBe("review");
  });

  it("skips reads while offline without poisoning freshness, then reads when online", async () => {
    let online = false;
    const resolveTask = vi
      .fn<(params: { readonly uid: string }) => Promise<ResolvedTaskLink>>()
      .mockResolvedValue({ spaceId: "nostreka", issue: "wygt", stage: "working" });

    const store = createTaskLinkStore({ resolveTask, canRead: () => online, now: () => 5_000 });
    expect(await store.read(UID_A)).toBeUndefined();
    expect(resolveTask).not.toHaveBeenCalled();

    online = true;
    await store.read(UID_A);
    expect(resolveTask).toHaveBeenCalledTimes(1);
    expect(store.get(UID_A)?.stage).toBe("working");
  });

  it("reuses a cached task on open without calling resolveTask again", async () => {
    const resolveTask = vi
      .fn<(params: { readonly uid: string }) => Promise<ResolvedTaskLink>>()
      .mockResolvedValue({ spaceId: "nostreka", issue: "wygt", stage: "working" });

    const store = createTaskLinkStore({ resolveTask, now: () => 1_000 });
    await store.read(UID_A);
    const opened = await store.open(UID_A);
    expect(opened).toMatchObject({ spaceId: "nostreka", issue: "wygt" });
    expect(resolveTask).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it, vi } from "vite-plus/test";
import {
  createTaskLinkStore,
  extractTaskLinks,
  TASK_LINK_FRESH_MS,
  taskUid,
  type ResolvedTaskLink,
} from "./messageTaskLinks";

const UID_A = "01MAPQ765GMS9NPPZQF4244Q4B";
const UID_B = "01MAPT7Q6CKNV5H3KJVY4RDDW0";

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

describe("extractTaskLinks", () => {
  it("extracts unique links in order, keeping labels and ignoring code blocks", () => {
    const markdown = [
      "Check [Fix login](nostreka://task/01MAPQ765GMS9NPPZQF4244Q4B) and",
      `also https://work.nostreka.dev/kata?issue=${UID_B}.`,
      `Repeated [again](nostreka://task/${UID_A}).`,
      `Inline \`nostreka://task/01ZZZZZZZZZZZZZZZZZZZZZZZZ\``,
      "```",
      "nostreka://task/01YYYYYYYYYYYYYYYYYYYYYYYY",
      "```",
    ].join("\n");
    expect(extractTaskLinks(markdown)).toEqual([
      { uid: UID_A, label: "Fix login" },
      { uid: UID_B },
    ]);
  });
});

describe("createTaskLinkStore", () => {
  it("shares in-flight and fresh reads, and refreshes only after 30 seconds", async () => {
    let clock = 1_000;
    let resolveFirst!: (value: ResolvedTaskLink) => void;
    const resolveTask = vi
      .fn<
        (params: { readonly uid: string; readonly paused?: boolean }) => Promise<ResolvedTaskLink>
      >()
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
        go: true,
      });

    const store = createTaskLinkStore({ resolveTask, now: () => clock });
    const first = store.read(UID_A);
    const second = store.read(UID_A);
    expect(resolveTask).toHaveBeenCalledTimes(1);

    resolveFirst({ spaceId: "nostreka", issue: "wygt", stage: "working", go: true });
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

  it("keeps a newer pause mutation over a slower earlier read", async () => {
    let clock = 1_000;
    let finishRead!: (value: ResolvedTaskLink) => void;
    const resolveTask = vi
      .fn<
        (params: { readonly uid: string; readonly paused?: boolean }) => Promise<ResolvedTaskLink>
      >()
      .mockImplementationOnce(
        () =>
          new Promise<ResolvedTaskLink>((resolve) => {
            finishRead = resolve;
          }),
      )
      .mockResolvedValueOnce({
        spaceId: "nostreka",
        issue: "wygt",
        stage: "paused",
        paused: true,
      });

    const store = createTaskLinkStore({ resolveTask, now: () => clock });
    const slowRead = store.read(UID_A);
    clock += 100;
    await store.setPaused(UID_A, true);
    expect(store.get(UID_A)).toMatchObject({ stage: "paused", paused: true });

    finishRead({ spaceId: "nostreka", issue: "wygt", stage: "working", go: true });
    await slowRead;
    expect(store.get(UID_A)).toMatchObject({ stage: "paused", paused: true });
  });

  it("re-reads the task after a failed pause mutation", async () => {
    let clock = 1_000;
    const resolveTask = vi
      .fn<
        (params: { readonly uid: string; readonly paused?: boolean }) => Promise<ResolvedTaskLink>
      >()
      .mockResolvedValueOnce({ spaceId: "nostreka", issue: "wygt", stage: "working", go: true })
      .mockRejectedValueOnce(new Error("conflict"))
      .mockResolvedValueOnce({ spaceId: "nostreka", issue: "wygt", stage: "done" });

    const store = createTaskLinkStore({ resolveTask, now: () => clock });
    await store.read(UID_A);
    clock += 100;
    await expect(store.setPaused(UID_A, true)).rejects.toThrow("conflict");
    await Promise.resolve();
    expect(resolveTask).toHaveBeenCalledTimes(3);
    expect(store.get(UID_A)?.stage).toBe("done");
  });

  it("skips reads while offline without poisoning freshness, then reads when online", async () => {
    let online = false;
    const resolveTask = vi
      .fn<
        (params: { readonly uid: string; readonly paused?: boolean }) => Promise<ResolvedTaskLink>
      >()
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
      .fn<
        (params: { readonly uid: string; readonly paused?: boolean }) => Promise<ResolvedTaskLink>
      >()
      .mockResolvedValue({ spaceId: "nostreka", issue: "wygt", stage: "working" });

    const store = createTaskLinkStore({ resolveTask, now: () => 1_000 });
    await store.read(UID_A);
    const opened = await store.open(UID_A);
    expect(opened).toMatchObject({ spaceId: "nostreka", issue: "wygt" });
    expect(resolveTask).toHaveBeenCalledTimes(1);
  });
});

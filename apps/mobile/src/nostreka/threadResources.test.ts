import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, LocationId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { MessageResolver } from "../i18n/messages";
import type { RemoteThreadResourceInput } from "./remoteClient";
import {
  createThreadResourceAtoms,
  formatThreadResourceError,
  isThreadResourceError,
  type ThreadResourceClientLike,
  type ThreadResourceHostRecord,
} from "./threadResources";

const envId = EnvironmentId.make("env-connect-1");
const threadId = ThreadId.make("thread-1");
const resolve = ((descriptor: unknown) =>
  typeof descriptor === "string"
    ? descriptor
    : typeof descriptor === "object" && descriptor !== null && "s" in descriptor
      ? String((descriptor as { s: unknown }).s)
      : String(descriptor)) as MessageResolver;

function createHarness(options?: {
  online?: boolean;
  channelActive?: boolean;
  readThreadResource?: (input: RemoteThreadResourceInput, signal?: AbortSignal) => Promise<unknown>;
}) {
  let host: ThreadResourceHostRecord = {
    hostId: "host-1",
    environmentId: envId,
    online: options?.online ?? true,
    httpBaseUrl: "https://host-1.remote.invalid",
  };
  let channelActive = options?.channelActive ?? true;
  const downloadToCache = vi.fn(async (url: string, opts?: { readonly filename?: string }) => ({
    uri: `file:///cache/${opts?.filename ?? "file"}?from=${encodeURIComponent(url)}`,
  }));
  const client: ThreadResourceClientLike = {
    channel: {
      get active() {
        return channelActive;
      },
    },
    ...(options?.readThreadResource !== undefined
      ? { readThreadResource: options.readThreadResource }
      : {}),
  };
  const atoms = createThreadResourceAtoms({
    findHost: (id) => (id === envId ? host : null),
    ensureHostClient: async () => client,
    downloadToCache,
  });
  return {
    atoms,
    downloadToCache,
    setOnline: (online: boolean) => {
      host = { ...host, online };
    },
    setChannelActive: (active: boolean) => {
      channelActive = active;
    },
  };
}

describe("threadResources", () => {
  it("loads changes and diffs over Connect thread.readResource", async () => {
    const { atoms } = createHarness({
      readThreadResource: async (input) => {
        if (input.kind === "changes") {
          return {
            kind: "changes",
            sources: [
              {
                locationId: LocationId.make("loc-1"),
                rangeId: null,
                cwd: "/repo",
                title: "mobile",
              },
            ],
          };
        }
        if (input.kind === "diff") {
          return {
            kind: "diff",
            diff: "diff --git a/a.ts b/a.ts\n+hello\n",
            truncated: false,
            files: [{ path: "a.ts", previousPath: null, additions: 1, deletions: 0 }],
          };
        }
        throw new Error("unexpected");
      },
    });

    const registry = AtomRegistry.make();
    const changes = await executeAtomQuery(registry, atoms.changesAtom(envId, threadId), {
      label: "test-changes",
    });
    expect(changes._tag).toBe("Success");
    if (changes._tag === "Success") {
      expect(changes.value).toHaveLength(1);
      expect(changes.value[0]?.title).toBe("mobile");
    }

    const diff = await executeAtomQuery(
      registry,
      atoms.diffAtom({
        environmentId: envId,
        threadId,
        locationId: LocationId.make("loc-1"),
        rangeId: null,
      }),
      { label: "test-diff" },
    );
    expect(diff._tag).toBe("Success");
    if (diff._tag === "Success") {
      expect(diff.value.diff).toContain("+hello");
      expect(diff.value.files[0]?.path).toBe("a.ts");
      expect(diff.value.diffHash).toMatch(/^tr:/);
    }
  });

  it("lists directories with kind:list and projects direct children on older servers", async () => {
    const { atoms } = createHarness({
      readThreadResource: async (input) => {
        if (input.kind === "list") {
          return {
            kind: "list",
            entries: [
              { path: "src", kind: "directory" },
              { path: "README.md", kind: "file" },
            ],
            truncated: false,
          };
        }
        if (input.kind === "search") {
          return {
            kind: "search",
            files: ["src/index.ts", "src/nested/util.ts", "README.md"],
            truncated: false,
          };
        }
        throw new Error("unexpected");
      },
    });

    const registry = AtomRegistry.make();
    const listed = await executeAtomQuery(
      registry,
      atoms.listAtom(envId, threadId, "", true, true),
      {
        label: "test-list",
      },
    );
    expect(listed._tag).toBe("Success");
    if (listed._tag === "Success") {
      expect(listed.value.entries.map((entry) => entry.path)).toEqual(["src", "README.md"]);
    }

    const fallbackRoot = await executeAtomQuery(
      registry,
      atoms.listAtom(envId, threadId, "", false, true),
      { label: "test-list-fallback-root" },
    );
    expect(fallbackRoot._tag).toBe("Success");
    if (fallbackRoot._tag === "Success") {
      expect(fallbackRoot.value.entries).toEqual([
        { path: "src", kind: "directory" },
        { path: "README.md", kind: "file" },
      ]);
    }

    const fallbackSubdir = await executeAtomQuery(
      registry,
      atoms.listAtom(envId, threadId, "src", false, true),
      { label: "test-list-fallback-subdir" },
    );
    expect(fallbackSubdir._tag).toBe("Success");
    if (fallbackSubdir._tag === "Success") {
      expect(fallbackSubdir.value.entries).toEqual([
        { path: "src/index.ts", kind: "file" },
        { path: "src/nested", kind: "directory" },
      ]);
    }
  });

  it("reads text files, images, and caches signed downloads to a local file URI", async () => {
    const { atoms, downloadToCache } = createHarness({
      readThreadResource: async (input) => {
        if (input.kind === "file") {
          return { kind: "file", path: input.path, contents: "const x = 1;", truncated: false };
        }
        if (input.kind === "image") {
          return { kind: "image", path: input.path, mime: "image/png", base64: "AAAA" };
        }
        if (input.kind === "download") {
          return {
            kind: "download",
            path: input.path,
            relativeUrl: "/assets/doc.pdf?s=1",
            sizeBytes: 42,
          };
        }
        throw new Error("unexpected");
      },
    });

    const registry = AtomRegistry.make();
    const file = await executeAtomQuery(registry, atoms.fileAtom(envId, threadId, "a.ts"), {
      label: "test-file",
    });
    expect(file._tag === "Success" && file.value.contents).toBe("const x = 1;");

    const image = await executeAtomQuery(registry, atoms.imageAtom(envId, threadId, "shot.png"), {
      label: "test-image",
    });
    expect(image._tag === "Success" && image.value.dataUri).toBe("data:image/png;base64,AAAA");

    const download = await executeAtomQuery(
      registry,
      atoms.downloadAtom(envId, threadId, "docs/doc.pdf"),
      { label: "test-download" },
    );
    expect(download._tag).toBe("Success");
    expect(downloadToCache).toHaveBeenCalledWith(
      "https://host-1.remote.invalid/assets/doc.pdf?s=1",
      expect.objectContaining({ filename: "doc.pdf" }),
    );
    if (download._tag === "Success") {
      expect(download.value.url.startsWith("file:///cache/doc.pdf")).toBe(true);
    }
  });

  it("surfaces clear reasons for denied, unsupported, channel drop, and offline hosts", async () => {
    const registry = AtomRegistry.make();

    const deniedHarness = createHarness({
      readThreadResource: async () => {
        throw new Error("denied");
      },
    });
    const denied = await executeAtomQuery(
      registry,
      deniedHarness.atoms.fileAtom(envId, threadId, "secret.txt"),
      { label: "test-denied" },
    );
    expect(denied._tag).toBe("Failure");
    if (denied._tag === "Failure") {
      const error = Cause.squash(denied.cause);
      expect(isThreadResourceError(error)).toBe(true);
      expect(formatThreadResourceError(error, resolve)).toBe(
        "This computer denied file access for this thread.",
      );
    }

    const droppedHarness = createHarness({
      channelActive: false,
      readThreadResource: async () => {
        throw new Error("channel closed");
      },
    });
    const dropped = await executeAtomQuery(
      registry,
      droppedHarness.atoms.fileAtom(envId, threadId, "dropped.txt"),
      { label: "test-dropped" },
    );
    expect(dropped._tag).toBe("Failure");
    if (dropped._tag === "Failure") {
      expect(formatThreadResourceError(Cause.squash(dropped.cause), resolve)).toBe(
        "This computer is offline.",
      );
    }

    const unsupportedHarness = createHarness({});
    const unsupported = await executeAtomQuery(
      registry,
      unsupportedHarness.atoms.fileAtom(envId, threadId, "other.txt"),
      { label: "test-unsupported" },
    );
    expect(unsupported._tag).toBe("Failure");
    if (unsupported._tag === "Failure") {
      expect(formatThreadResourceError(Cause.squash(unsupported.cause), resolve)).toBe(
        "This computer does not allow reading thread files over Connect.",
      );
    }

    const noSearchHarness = createHarness({
      readThreadResource: async () => {
        throw new Error("should not call");
      },
    });
    const noSearch = await executeAtomQuery(
      registry,
      noSearchHarness.atoms.listAtom(envId, threadId, "", false, false),
      { label: "test-no-search" },
    );
    expect(noSearch._tag).toBe("Failure");
    if (noSearch._tag === "Failure") {
      expect(formatThreadResourceError(Cause.squash(noSearch.cause), resolve)).toBe(
        "This computer does not allow reading thread files over Connect.",
      );
    }

    const offlineHarness = createHarness({ online: false });
    const offline = await executeAtomQuery(
      registry,
      offlineHarness.atoms.fileAtom(envId, threadId, "offline.txt"),
      { label: "test-offline" },
    );
    expect(offline._tag).toBe("Failure");
    if (offline._tag === "Failure") {
      expect(formatThreadResourceError(Cause.squash(offline.cause), resolve)).toBe(
        "This computer is offline.",
      );
    }
  });
});

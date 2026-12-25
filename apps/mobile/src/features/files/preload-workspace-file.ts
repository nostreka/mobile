import { AuthFilesystemReadScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { readEnvironmentScope } from "../../state/session";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import {
  isWorkspaceBrowserPreviewPath,
  isWorkspaceImagePreviewPath,
} from "@t3tools/shared/filePreview";

import { isConnectHostEnvironment, threadResourceFileAtom } from "../../nostreka/threadResources";
import { appAtomRegistry } from "../../state/atom-registry";
import { projectEnvironment } from "../../state/projects";
import { isVideoPreviewFile } from "./filePath";
import { prepareSourceFileDocument } from "./source-file-document";
import { sourceHighlightAtom } from "./sourceHighlightingState";
import type { HighlightScheme } from "../../lib/highlights";

const inFlightPreloads = new Map<string, Promise<void>>();
const MAX_HIGHLIGHT_PRELOAD_CHARACTERS = 256 * 1024;

function preloadKey(input: {
  readonly cwd: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly relativePath: string;
}): string {
  return JSON.stringify([
    input.environmentId,
    input.cwd,
    input.threadId ?? null,
    input.relativePath,
  ]);
}

export function preloadWorkspaceFileContents(input: {
  readonly cwd: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly relativePath: string;
  readonly theme: HighlightScheme;
}): void {
  const canReadFiles = readEnvironmentScope(input.environmentId, AuthFilesystemReadScope);
  const useThreadResource =
    !canReadFiles && input.threadId != null && isConnectHostEnvironment(input.environmentId);
  if (
    (!canReadFiles && !useThreadResource) ||
    (canReadFiles && input.cwd === null) ||
    isWorkspaceBrowserPreviewPath(input.relativePath) ||
    isWorkspaceImagePreviewPath(input.relativePath) ||
    isVideoPreviewFile(input.relativePath)
  ) {
    return;
  }

  const key = preloadKey(input);
  if (inFlightPreloads.has(key)) {
    return;
  }

  const preload = (
    useThreadResource
      ? executeAtomQuery(
          appAtomRegistry,
          threadResourceFileAtom(input.environmentId, input.threadId!, input.relativePath),
          {
            label: "workspace file preload",
            reportDefect: false,
            reportFailure: false,
          },
        )
      : executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.readFile({
            environmentId: input.environmentId,
            input: { cwd: input.cwd!, relativePath: input.relativePath },
          }),
          {
            label: "workspace file preload",
            reportDefect: false,
            reportFailure: false,
          },
        )
  )
    .then(async (result) => {
      if (result._tag === "Success") {
        const document = prepareSourceFileDocument(result.value.contents);
        if (document.contents.length <= MAX_HIGHLIGHT_PRELOAD_CHARACTERS) {
          await executeAtomQuery(
            appAtomRegistry,
            sourceHighlightAtom({
              path: input.relativePath,
              contents: document.contents,
              theme: input.theme,
            }),
            {
              label: "workspace source highlight preload",
              reportDefect: false,
              reportFailure: false,
            },
          );
        }
      }
    })
    .finally(() => {
      inFlightPreloads.delete(key);
    });

  inFlightPreloads.set(key, preload);
}

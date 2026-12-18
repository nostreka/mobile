import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  SOURCE_CONTROL_MEDIA_ASSET,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Effect from "effect/Effect";
import { isNostrekaRemoteUrl } from "../nostreka/hostRouter";
import { nativeAsset } from "./nativeAsset";
import type { ImageSource } from "expo-image";

// Rows displaying the same image share a file through short scrolls out of view.
const cachedImage = Atom.family((url: string) =>
  Atom.make((get) => {
    const controller = new AbortController();
    let release: (() => void) | undefined;
    get.addFinalizer(() => {
      controller.abort();
      release?.();
    });
    return Effect.tryPromise({
      try: async () => {
        const file = await nativeAsset(url, controller.signal);
        if (controller.signal.aborted) file.dispose();
        else release = file.dispose;
        return file.uri;
      },
      catch: () => "image-unavailable" as const,
    });
  }).pipe(Atom.setIdleTTL(30_000), Atom.withLabel("mobile:connect-image")),
);
const noImage = Atom.make(AsyncResult.initial<string>());

export function useNativeImageUri(url: string | null) {
  const remote = url !== null && isNostrekaRemoteUrl(url);
  const atom = remote ? cachedImage(url) : noImage;
  const image = useAtomValue(atom);
  const retry = useAtomRefresh(atom);
  return {
    uri: remote ? (image._tag === "Success" ? image.value : null) : url,
    failed: remote && image._tag === "Failure" && !image.waiting,
    retry,
  };
}

/**
 * Signed URLs change on each mint and reconnect, so a URL-keyed cache misses every time.
 * Content that cannot change caches under its identity, and host files under the revision the
 * server read. Anything else stays keyed by URL.
 */
export function assetImageCacheKey(
  environmentId: EnvironmentId,
  resource: AssetResource,
  fileRevision?: string,
): string | undefined {
  switch (resource._tag) {
    case "attachment":
      return `t3-attachment:${JSON.stringify([environmentId, resource.attachmentId])}`;
    case SOURCE_CONTROL_MEDIA_ASSET: {
      const media = sourceControlClients.mediaUrl(resource.url);
      return media?.immutable
        ? `t3-media:${JSON.stringify([environmentId, media.fetchUrl])}`
        : undefined;
    }
    case "media-file":
    case "workspace-file":
    case "draft-workspace-file":
      return fileRevision === undefined
        ? undefined
        : `t3-file:${JSON.stringify([
            environmentId,
            resource._tag === "draft-workspace-file" ? resource.cwd : resource.threadId,
            resource.path,
            fileRevision,
          ])}`;
    // A tool can replace the image at its index, and nothing cheap identifies its bytes.
    default:
      return undefined;
  }
}

export function assetImageSource(
  environmentId: EnvironmentId,
  resource: AssetResource,
  uri: string,
  fileRevision?: string,
): ImageSource {
  const cacheKey = assetImageCacheKey(environmentId, resource, fileRevision);
  return cacheKey === undefined ? { uri } : { uri, cacheKey };
}

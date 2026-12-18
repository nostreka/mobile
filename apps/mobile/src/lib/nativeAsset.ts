import type { File } from "expo-file-system";
import { downloadAssetToCacheFile, isNostrekaRemoteUrl } from "../nostreka/hostRouter";

export async function nativeAsset(uri: string, signal: AbortSignal, filename?: string) {
  if (!isNostrekaRemoteUrl(uri)) return { uri, dispose: () => {} };
  const file = await downloadAssetToCacheFile(uri, { signal, ...(filename ? { filename } : {}) });
  if (signal.aborted) {
    file.dispose();
    signal.throwIfAborted();
  }
  return file;
}

// Keep the destination's original name and sharing lifetime, including Android handoff.
export async function downloadNativeFile(url: string, file: File, signal: AbortSignal) {
  const { File } = await import("expo-file-system");
  if (!isNostrekaRemoteUrl(url)) return File.downloadFileAsync(url, file, { signal });
  const cached = await nativeAsset(url, signal);
  try {
    await new File(cached.uri).move(file);
    return file;
  } finally {
    cached.dispose();
  }
}

import { readFileRef, type FileRef } from "@t3tools/contracts";

export function legacyRef(
  spaceId: string,
  origin: FileRef["origin"],
  id: string,
  revisionId: string,
  currentRevisionId = revisionId,
): FileRef {
  const itemId =
    origin === "attachment" || origin === "html"
      ? "legacy:" + JSON.stringify([spaceId, origin, id])
      : id;
  return {
    version: 1,
    spaceId,
    origin,
    itemId,
    revisionId,
    currentRevisionId,
    delivery: "unknown",
  };
}

export function messageFile<
  T extends {
    id: string;
    fileRef?: FileRef;
    fileId?: string;
    version?: string | number;
    latestAttachmentId?: string;
    publishedHeight?: number;
  },
>(file: T, spaceId: string, eventId?: string) {
  const ref = readFileRef(file.fileRef);
  if (ref?.spaceId === spaceId) return { ...file, fileRef: ref };
  if (eventId && file.id.startsWith("job-")) {
    const source = file.id.slice(4);
    const key = eventId.startsWith("integration/") ? JSON.stringify([eventId, source]) : source;
    return {
      ...file,
      fileRef: legacyRef(spaceId, file.publishedHeight ? "html" : "attachment", key, source),
    };
  }
  const fileRef =
    file.version && file.fileId
      ? legacyRef(spaceId, "html", file.fileId, file.id, file.latestAttachmentId)
      : legacyRef(spaceId, "attachment", file.id, file.id);
  return { ...file, fileRef };
}

export function documentRef(
  spaceId: string,
  entry: { fileRef?: unknown; itemId?: string; revisionId: string },
  revisionId: string,
) {
  const current = readFileRef(entry.fileRef);
  if (current?.spaceId === spaceId && current.revisionId === revisionId) return current;
  const id = entry.itemId ?? (current?.spaceId === spaceId ? current.itemId : undefined);
  return id ? legacyRef(spaceId, "file", id, revisionId, entry.revisionId) : undefined;
}

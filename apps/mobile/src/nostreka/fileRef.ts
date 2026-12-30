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

export function reuseRevision(value: unknown, spaceId?: string) {
  const ref = readFileRef(value);
  if (ref?.delivery !== "confirmed" || (spaceId !== undefined && ref.spaceId !== spaceId))
    return {};
  return { reuse: { itemId: ref.itemId, revisionId: ref.revisionId } };
}

export type LibraryItem = {
  id: string;
  spaceId: string;
  kind: string;
  fileRef?: unknown;
  versions: readonly { id: string; name: string; createdAt: string }[];
};

export function libraryChoices(items: readonly LibraryItem[], spaceId: string) {
  return items.flatMap((item) => {
    const ref = readFileRef(item.fileRef);
    if (
      item.kind !== "file" ||
      item.spaceId !== spaceId ||
      ref?.delivery !== "confirmed" ||
      ref.spaceId !== spaceId ||
      ref.itemId !== item.id
    )
      return [];
    return item.versions.map(({ id, name, createdAt }, index) => ({
      spaceId,
      name,
      createdAt,
      version: item.versions.length - index,
      ref: { source: "library" as const, threadId: item.id, messageId: id, fileId: item.id },
    }));
  });
}

export function selectedRevision(
  choice: ReturnType<typeof libraryChoices>[number],
  value: unknown,
) {
  const ref = readFileRef(value);
  return ref?.delivery === "confirmed" &&
    ref.spaceId === choice.spaceId &&
    ref.itemId === choice.ref.threadId &&
    ref.revisionId === choice.ref.messageId
    ? ref
    : undefined;
}

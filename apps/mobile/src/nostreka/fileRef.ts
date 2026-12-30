import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import { readFileRef, type FileRef, type FileDelivery } from "@t3tools/contracts";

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
    fileRef?: FileRef | undefined;
    delivery?: Pick<FileDelivery, "state"> | undefined;
    documentId?: string;
    fileId?: string;
    version?: string | number;
    latestAttachmentId?: string;
    publishedHeight?: number;
  },
>(file: T, spaceId: string, eventId?: string) {
  const ref = readFileRef(file.fileRef);
  if (ref?.spaceId === spaceId) return { ...file, fileRef: ref };
  const origin = file.publishedHeight ? "html" : "attachment";
  let locator: FileRef;
  if (eventId && file.id.startsWith("job-")) {
    const source = file.id.slice(4);
    const key = eventId.startsWith("integration/") ? JSON.stringify([eventId, source]) : source;
    locator = legacyRef(spaceId, origin, file.documentId ?? key, source);
  } else {
    locator =
      file.version && file.fileId
        ? legacyRef(spaceId, origin, file.fileId, file.id, file.latestAttachmentId)
        : legacyRef(spaceId, "attachment", file.id, file.id);
  }
  const state = file.delivery?.state;
  if (state === "pending" || state === "failed") locator = { ...locator, delivery: state };
  return { ...file, fileRef: locator };
}

// Direct hosts report progress before the library can assign a version.
export function feedDelivery(feed: readonly ThreadFeedEntry[], spaceId: string | undefined) {
  if (!spaceId) return feed;
  const provisional = (file: {
    fileRef?: FileRef | undefined;
    delivery?: FileDelivery | undefined;
  }) => !file.fileRef && (file.delivery?.state === "pending" || file.delivery?.state === "failed");
  let updated: ThreadFeedEntry[] | undefined;
  for (const [index, entry] of feed.entries()) {
    let next: ThreadFeedEntry;
    if (entry.type === "published-file" && provisional(entry.attachment)) {
      next = { ...entry, attachment: messageFile(entry.attachment, spaceId) };
    } else if (entry.type === "html-render" && provisional(entry.render)) {
      const render = entry.render;
      const { fileRef } = messageFile(
        {
          ...render,
          id: render.attachmentId,
          publishedHeight: render.height,
          fileId: render.fileId ?? render.attachmentId,
          version: render.version ?? 1,
        },
        spaceId,
      );
      next = { ...entry, render: { ...render, fileRef } };
    } else if (entry.type === "message" && entry.message.attachments.some(provisional)) {
      const attachments = entry.message.attachments.map((file) =>
        provisional(file) ? messageFile(file, spaceId) : file,
      );
      next = { ...entry, message: { ...entry.message, attachments } };
    } else continue;
    (updated ??= [...feed])[index] = next;
  }
  return updated ?? feed;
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
  versions: readonly { id: string; name: string; createdAt: string; version?: number }[];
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
    return item.versions.map(({ id, name, createdAt, version }) => ({
      spaceId,
      name,
      createdAt,
      version,
      ref: { source: "library" as const, threadId: item.id, messageId: id, fileId: item.id },
    }));
  });
}

export type LibraryRevision = Pick<FileRef, "spaceId" | "itemId" | "revisionId">;

export function selectedRevision(choice: LibraryRevision, value: unknown) {
  const ref = readFileRef(value);
  return ref?.delivery === "confirmed" &&
    ref.spaceId === choice.spaceId &&
    ref.itemId === choice.itemId &&
    ref.revisionId === choice.revisionId
    ? ref
    : undefined;
}

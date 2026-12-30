import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import type { FileDelivery, FileRef } from "@t3tools/contracts";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { Atom } from "effect/reactivity";
import { createContext } from "react";
import type { FileSource } from "./FileDetails";
import { conversationFiles, type ConversationFiles } from "./fileState";

export interface ThreadFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly version?: number;
  readonly htmlRender?: true;
  readonly fileRef?: FileRef | undefined;
  readonly source: FileSource;
  readonly delivery?: FileDelivery | undefined;
}

/** The files a thread's loaded messages sent, oldest first. */
export function threadFiles(feed: ReadonlyArray<ThreadFeedEntry>) {
  return conversationFiles(
    feed.flatMap((entry): ReadonlyArray<ThreadFile> => {
      const at = entry.createdAt;
      if (entry.type === "published-file")
        return [{ ...entry.attachment, source: { sender: { kind: "agent" }, at } }];
      if (entry.type === "html-render") {
        const { attachmentId, title, version, fileRef } = entry.render;
        return [
          {
            id: attachmentId,
            name: htmlRenderFileName(title),
            mimeType: "text/html",
            sizeBytes: 0,
            ...(version === undefined ? {} : { version }),
            htmlRender: true,
            fileRef,
            delivery: entry.render.delivery,
            source: { sender: { kind: "agent" }, at },
          },
        ];
      }
      if (entry.type !== "message" || !entry.message.attachments?.length) return [];
      const { message } = entry;
      const { attribution, guestName } = resolveUserMessagePresentation(message);
      const sender: FileSource["sender"] =
        guestName !== undefined
          ? { kind: "named", name: guestName }
          : { kind: message.role === "user" && attribution === null ? "you" : "agent" };
      return message.attachments.map((file) => ({ ...file, source: { sender, at } }));
    }),
  );
}

export const NO_THREAD_FILES = threadFiles([]);

/** For the cards inside a thread's feed. */
export const ThreadFilesContext = createContext<ConversationFiles<ThreadFile>>(NO_THREAD_FILES);

/** For the reader, which opens over the feed; `scopedThreadKey` names the thread. */
export const threadFilesAtom = Atom.family((threadKey: string) =>
  Atom.make<ConversationFiles<ThreadFile> & { partial?: boolean }>({
    ...NO_THREAD_FILES,
    partial: true,
  }).pipe(Atom.withLabel(`thread-files:${threadKey}`)),
);

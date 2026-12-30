import type { FileSource } from "./FileDetails";
import { conversationFiles, type ConversationFiles } from "./fileState";
import { writeGeneratedAttachmentFile } from "../lib/attachmentDownload";
import { noteReadFailure } from "./missingFiles";
import { base64ToBytes } from "./remoteClient";
import { loadSentFile } from "./savedFile";
import { nostrekaTetClient as tet, type TetContactState, type TetWorkFile } from "./tetClient";

export interface TetSentFile extends TetWorkFile {
  /** The message `contactFile` takes for it. */
  readonly messageId: string;
  readonly source: FileSource;
}

const known = new WeakMap<TetContactState, ConversationFiles<TetSentFile>>();

/** The files of the loaded part of Tet's conversation, oldest first, with those of its helpers. */
export function tetFiles(contact: TetContactState): ConversationFiles<TetSentFile> {
  const cached = known.get(contact);
  if (cached) return cached;
  const sent = [
    ...(contact.page?.messages ?? []).flatMap((message) =>
      ((message.eventId && contact.eventFiles[message.eventId]) || message.files || []).map(
        (file): TetSentFile => ({
          ...file,
          messageId: message.id,
          source: {
            at: message.createdAt,
            sender:
              message.role === "user" && !message.agent
                ? { kind: "you" }
                : { kind: "named", name: message.agent ? message.author : "Tet" },
          },
        }),
      ),
    ),
    ...contact.matters.flatMap((matter) =>
      [
        { result: matter.result, files: matter.files },
        ...(matter.replies ?? []).flatMap((reply) =>
          "own" in reply && reply.own ? [] : [{ result: reply.result, files: reply.files }],
        ),
      ].flatMap(({ result, files }) =>
        result === undefined || !files
          ? []
          : files.flatMap((file): ReadonlyArray<TetSentFile> =>
              typeof file === "string"
                ? []
                : [
                    {
                      ...file,
                      messageId: result,
                      source: { at: matter.cardAt ?? 0, sender: { kind: "helper" } },
                    },
                  ],
            ),
      ),
    ),
  ];
  const files = conversationFiles(
    sent.sort((a, b) => new Date(a.source.at).getTime() - new Date(b.source.at).getTime()),
  );
  known.set(contact, files);
  return files;
}

export const tetFileKey = (messageId: string, fileId: string) => `tet:${messageId}:${fileId}`;

/** Brings a local copy of a file from Tet's conversation: a saved one from the library, the rest from its message. */
export function loadTetFile(
  messageId: string,
  { id, name, mime, fileRef }: Pick<TetWorkFile, "id" | "name" | "mime" | "fileRef">,
  signal: AbortSignal,
) {
  const attachment = { name, mimeType: mime };
  return loadSentFile({ ...attachment, fileRef }, signal, async () => {
    try {
      const { base64 } = await tet.contactFile(messageId, id, signal);
      return await writeGeneratedAttachmentFile({ attachment, bytes: base64ToBytes(base64) });
    } catch (error) {
      noteReadFailure(tetFileKey(messageId, id), error);
      throw error;
    }
  });
}

export type TetFileParams = {
  readonly messageId: string;
  readonly fileId: string;
  readonly name: string;
  readonly mime: string;
};

export const tetFileParams = (
  messageId: string,
  { id, name, mime }: TetWorkFile,
): TetFileParams => ({ messageId, fileId: id, name, mime });

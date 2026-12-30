import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ThreadFile } from "../../nostreka/threadFiles";

export type AttachmentFileRouteParams = {
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly draftKey?: string;
  readonly htmlRender?: "1";
};

/** Opens a file a thread's message sent, in exactly the version it sent. */
export const threadFileParams = (
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
  file: Pick<ThreadFile, "id" | "name" | "mimeType" | "sizeBytes" | "htmlRender">,
): AttachmentFileRouteParams => ({
  environmentId: String(environmentId),
  ...(threadId === null ? {} : { threadId: String(threadId) }),
  attachmentId: file.id,
  name: file.name,
  mimeType: file.mimeType,
  sizeBytes: String(file.sizeBytes),
  ...(file.htmlRender ? { htmlRender: "1" as const } : {}),
});

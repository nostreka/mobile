const NEW_TASK_DRAFT_PREFIX = "new-task:";

export function newTaskDraftKey(draftId: string): string {
  return `${NEW_TASK_DRAFT_PREFIX}${draftId}`;
}

export function projectlessDraftKey(id: string) {
  return newTaskDraftKey("projectless-" + id);
}

const SPACE_DRAFT_PREFIX = projectlessDraftKey("space:");

/** The message typed on a Space's page. It starts a thread there wherever it is sent from. */
export const spaceDraftKey = (spaceId: string) => SPACE_DRAFT_PREFIX + spaceId;

export const draftSpaceId = (key: string) =>
  key.startsWith(SPACE_DRAFT_PREFIX) ? key.slice(SPACE_DRAFT_PREFIX.length) : null;

export function isProjectlessDraftKey(key: string) {
  return key.startsWith("new-task:projectless-") || key.startsWith("new-task:projectless:");
}

export function isNewTaskDraftKey(draftKey: string): boolean {
  return draftKey.startsWith(NEW_TASK_DRAFT_PREFIX);
}

export function restoredNewTaskDraftKey(messageId: string): string {
  return newTaskDraftKey(`restored-${messageId}`);
}

export function parseLegacyNewTaskDraftKey(
  draftKey: string,
): { readonly environmentId: string; readonly projectId: string } | null {
  if (!isNewTaskDraftKey(draftKey) || isProjectlessDraftKey(draftKey)) {
    return null;
  }
  const scope = draftKey.slice(NEW_TASK_DRAFT_PREFIX.length);
  const separator = scope.lastIndexOf(":");
  if (separator <= 0 || separator === scope.length - 1) {
    return null;
  }
  return { environmentId: scope.slice(0, separator), projectId: scope.slice(separator + 1) };
}

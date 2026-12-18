import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

export function scopedProjectKey(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
): string {
  if (projectId === null) return environmentId;
  return `${environmentId}:${projectId}`;
}

export function scopedThreadKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}:${threadId}`;
}

import { SCRATCH_PROJECT_TITLE } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { useGT } from "gt-react-native";

/** The server names the scratch project in English; every other title is the folder's own name. */
export function displayProjectTitle(
  project: Pick<EnvironmentProject, "title" | "isScratch"> | null | undefined,
  gt: ReturnType<typeof useGT>,
) {
  return project?.isScratch && project.title === SCRATCH_PROJECT_TITLE
    ? gt`No project`
    : project?.title;
}

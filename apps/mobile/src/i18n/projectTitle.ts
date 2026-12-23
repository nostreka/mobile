import { SCRATCH_PROJECT_TITLE } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { msg, type useGT } from "gt-react-native";

import type { MessageResolver } from "./messages";

type TitledProject = Pick<EnvironmentProject, "title" | "isScratch">;

/** The server names the scratch project in English; every other title is the folder's own name. */
const isUnnamedScratch = (project: TitledProject | null | undefined) =>
  project?.isScratch === true && project.title === SCRATCH_PROJECT_TITLE;

export function displayProjectTitle(
  project: TitledProject | null | undefined,
  gt: ReturnType<typeof useGT>,
) {
  return isUnnamedScratch(project) ? gt`No project` : project?.title;
}

/** `displayProjectTitle` for code that holds a message resolver. */
export function resolveProjectTitle(project: TitledProject, resolve: MessageResolver) {
  return isUnnamedScratch(project) ? resolve(msg("No project")) : project.title;
}

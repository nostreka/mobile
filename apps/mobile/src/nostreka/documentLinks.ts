import type { TaskStage } from "./taskBoard";

/** The document that a task or another document comes from, as the home may show it in this Space. */
export type LinkedSource =
  | { readonly unavailable: true }
  | {
      readonly unavailable?: undefined;
      readonly spaceId: string;
      readonly space: string;
      readonly itemId: string;
      readonly name: string;
      /** The version that was used, when it is known. */
      readonly revisionId?: string;
      readonly isCurrent?: boolean;
    };

export interface LinkedTask {
  readonly project: string;
  readonly projectName: string;
  readonly ref: string;
  readonly uid: string;
  readonly title: string;
  readonly stage: string;
}

export interface LinkedDocument {
  readonly spaceId: string;
  readonly space: string;
  readonly itemId: string;
  readonly name: string;
  readonly tasks: readonly LinkedTask[];
}

export interface DocumentLinks {
  readonly source: LinkedSource | null;
  readonly documents: readonly LinkedDocument[];
  readonly tasks: readonly LinkedTask[];
  /** Some of the work is in a Space that this one may not see. */
  readonly hidden: boolean;
  readonly partial: boolean;
}

export const hasLinks = (links: DocumentLinks) =>
  !!links.source ||
  links.documents.length + links.tasks.length > 0 ||
  links.hidden ||
  links.partial;

export const fileName = (path: string) => path.split("/").at(-1) ?? path;

/** The stages the phone knows. A newer home can send another one. */
export const linkedStage = (task: LinkedTask, known: object): TaskStage | null =>
  task.stage in known ? (task.stage as TaskStage) : null;

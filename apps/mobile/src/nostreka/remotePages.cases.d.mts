import type { PagesEvent, PageView, ReturnedPage } from "./remotePages.mjs";

type Shows = Omit<PageView, "request"> & {
  /** Only its ID. */
  readonly request: string | null;
};

export interface Case {
  readonly name: string;
  readonly events: ReadonlyArray<PagesEvent>;
  /** Everything that was asked of Browser, the viewer and the person. */
  readonly does: ReadonlyArray<string>;
  /** The periods in which a view was asked for the field, where that matters. */
  readonly looks?: ReadonlyArray<number>;
  /** Which of the three requests of the table are over in the end, where that matters. */
  readonly over?: ReadonlyArray<string>;
  /** What the tab shows in the end. */
  readonly shows?: Partial<Shows>;
  /** What each question says about its page in the end. */
  readonly answers?: Readonly<Record<string, ReturnedPage | null>>;
  /** The tab that `shows` is about, if not the first one. */
  readonly tab?: string;
}

export const CASES: Readonly<Record<string, ReadonlyArray<Case>>>;

/** Runs the events of a case from nothing. */
export function play(row: Case): {
  readonly does: ReadonlyArray<string>;
  readonly looks: ReadonlyArray<number>;
  readonly over: ReadonlyArray<string>;
  readonly shows: Shows;
  readonly answers: Readonly<Record<string, ReturnedPage | null>>;
};

/** What holds in every order of events, in words. */
export const RULES: Readonly<Record<string, string>>;

/** Plays random sequences, each from its own seed, and returns the first one that breaks a rule. */
export function explore(options: {
  readonly seed?: number;
  readonly runs: number;
  readonly moves: number;
}): {
  readonly seed: number;
  readonly rule: string;
  readonly says: string;
  readonly detail: unknown;
  readonly trace: ReadonlyArray<PagesEvent>;
} | null;

/** A copy of nostreka/nostreka's test/thread-list.cases.mjs. */
export const CASES: ReadonlyArray<{
  readonly name: string;
  readonly spaces: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly parentId?: string;
    readonly archived?: boolean;
  }>;
  readonly chosen?: ReadonlyArray<string>;
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly spaceId: string;
    readonly days: number;
    readonly pinned?: boolean;
    readonly settled?: boolean;
    readonly unread?: boolean;
    readonly waiting?: boolean;
    readonly running?: boolean;
    readonly hidden?: boolean;
  }>;
  readonly list: {
    readonly pinned: ReadonlyArray<string>;
    readonly groups: Readonly<Record<string, ReadonlyArray<string>>>;
    readonly singles: ReadonlyArray<string>;
  };
}>;

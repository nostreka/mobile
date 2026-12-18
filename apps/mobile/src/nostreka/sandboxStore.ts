import { writeFileAtomically } from "../lib/atomic-file";

/** One JSON document that only this app process reads and writes. */
export interface SandboxJsonStore {
  /** `null` when the document is missing or unreadable. */
  load(): Promise<unknown>;
  save(value: unknown): Promise<void>;
  delete(): Promise<void>;
}

/** A JSON file in the app's documents directory. Operations apply in call order. */
export function createSandboxJsonStore(filename: string): SandboxJsonStore {
  const file = async () => {
    const { File, Paths } = await import("expo-file-system");
    return new File(Paths.document, filename);
  };
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = queue.then(operation);
    queue = next.catch(() => undefined);
    return next;
  };
  return {
    load: () =>
      enqueue(async () => {
        const target = await file();
        if (!target.exists) return null;
        try {
          return JSON.parse(await target.text()) as unknown;
        } catch {
          return null;
        }
      }),
    save: (value) => enqueue(async () => writeFileAtomically(await file(), JSON.stringify(value))),
    delete: () =>
      enqueue(async () => {
        const target = await file();
        if (target.exists) target.delete();
      }),
  };
}

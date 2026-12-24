/** The viewer answers within 20 seconds, so a longer silence means that it is gone. */
const SETTLE_MS = 21_000;

/**
 * Asks the viewer whether everything the person did has arrived. Only its answer to the last
 * question counts, and a viewer that goes away first has not confirmed anything.
 */
export function createSettler(ask: (attempt: number) => void) {
  let attempt = 0;
  let stopped = false;
  let until = 0;
  let waiting: ((ok: boolean) => void) | null = null;
  const finish = (ok: boolean) => {
    const done = waiting;
    waiting = null;
    done?.(ok);
  };
  return {
    wait(): Promise<boolean> {
      finish(false);
      if (stopped) return Promise.resolve(false);
      return new Promise((resolve) => {
        const timer = setTimeout(() => finish(false), SETTLE_MS);
        waiting = (ok) => {
          clearTimeout(timer);
          resolve(ok);
        };
        until = Date.now() + SETTLE_MS;
        ask(++attempt);
      });
    },
    answer(id: number, ok: boolean) {
      // Timers stand still while the app is suspended, so an answer can come long after the end.
      if (id === attempt) finish(ok && Date.now() <= until);
    },
    stop() {
      stopped = true;
      finish(false);
    },
  };
}

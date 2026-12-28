import { ApiError } from "./api";
import { shared } from "./store";

const IDLE = { running: false, done: 0, total: 0 };

/** Work on one item after another that carries on while other screens are open. `work` says whether it found something. */
export function makeQueue(work: (id: number) => Promise<boolean>) {
  const now = shared(IDLE);
  let turn = 0; // goes up when someone presses Stop, which ends the run that was going

  /** Answers with how many items had something, and what went wrong. Null when it was stopped or is already running. */
  async function run(ids: number[]): Promise<{ found: number; error?: unknown } | null> {
    if (now.get().running) return null;
    const mine = ++turn;
    let found = 0;
    try {
      for (const [index, id] of ids.entries()) {
        now.set({ running: true, done: index, total: ids.length });
        try {
          if (await work(id)) found++;
        } catch (error) {
          if (turn !== mine) return null;
          // An item that was deleted meanwhile, or lost its picture, doesn't hold up the others.
          if (!(error instanceof ApiError && [404, 409].includes(error.status))) return { found, error };
        }
        if (turn !== mine) return null;
      }
      return { found };
    } finally {
      if (turn === mine) now.set(IDLE);
    }
  }

  const stop = () => {
    turn++;
    now.set(IDLE);
  };
  return { use: now.use, run, stop };
}

import type { AnalysisStatus } from "@ea/engine";
import { accountFetch } from "../../../lib/account-fetch";
import { isSessionEnded, reportSessionEnded } from "../../../lib/session-ended";

export const POLL_INTERVAL_MS = 4_000;
/** Turns an answer may take before it is given up and asked for again. */
const MAX_TURNS = 5;

/** Asks for the analysis until it ends; returns how to stop asking. */
export function watchAnalysis(url: string, onEnd: () => void): () => void {
  let request: { control: AbortController; turns: number } | null = null;

  async function poll() {
    if (isSessionEnded()) return;
    // One at a time: a slow server is not asked again meanwhile.
    if (request && ++request.turns < MAX_TURNS) return;
    request?.control.abort();
    const control = new AbortController();
    const current = { control, turns: 0 };
    request = current;
    try {
      const response = await accountFetch(url, {
        cache: "no-store",
        signal: control.signal,
      });
      if (control.signal.aborted || reportSessionEnded(response)) return;
      if (!response.ok) return;
      const payload = (await response.json()) as {
        analysis?: { status?: AnalysisStatus };
      } | null;
      // Stopped, or given up, while the answer was being read.
      if (control.signal.aborted) return;
      const status = payload?.analysis?.status;
      if (status && status !== "queued" && status !== "running") onEnd();
    } catch {
      // Transient failures are ignored: the student can also refresh by hand.
    } finally {
      if (request === current) request = null;
    }
  }

  const timer = setInterval(poll, POLL_INTERVAL_MS);
  return () => {
    clearInterval(timer);
    request?.control.abort();
  };
}

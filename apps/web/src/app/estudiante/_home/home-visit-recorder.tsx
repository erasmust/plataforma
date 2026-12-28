"use client";

import { useEffect } from "react";
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";

/**
 * Records that the student looked at their home (M6-08). From the browser,
 * once per page view, so a link prefetch never counts as a visit. Failing to
 * record only makes the next «Desde tu última visita» less precise, unless the
 * page can no longer be used.
 */
export function HomeVisitRecorder() {
  useEffect(() => {
    accountFetch("/api/estudiante/inicio/visita", {
      method: "POST",
      keepalive: true,
    })
      .then(reportSessionEnded)
      .catch(() => {});
  }, []);
  return null;
}

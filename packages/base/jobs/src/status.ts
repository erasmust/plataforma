/**
 * States of a background job, as in ARQUITECTURA (section 6):
 * en cola → en curso → hecho · reintentando · fallido definitivo.
 * "cancelled" exists in the queue but nothing in the platform cancels yet.
 */
export type JobStatus =
  "queued" | "running" | "done" | "retrying" | "failed" | "cancelled";

/** The states pg-boss stores in jobs.job.state. */
export type QueueState =
  "created" | "retry" | "active" | "completed" | "cancelled" | "failed";

const STATUS_BY_STATE: Record<QueueState, JobStatus> = {
  created: "queued",
  retry: "retrying",
  active: "running",
  completed: "done",
  cancelled: "cancelled",
  failed: "failed",
};

export function toJobStatus(state: QueueState): JobStatus {
  return STATUS_BY_STATE[state];
}

import { closeDb } from "@ea/db";
import { closeJobs, enqueue } from "@ea/jobs";
import {
  buildValueIndicatorsJobPayload,
  generateValueIndicatorsReport,
  mobilityValueIndicatorsReportJob,
} from "@ea/mobility";
import { log } from "../log.ts";
import { parseValueIndicatorsArgs } from "./value-indicators-args.ts";

// Usage:
//   pnpm jobs:value-indicators [-- --academic-year 2026-27 --min-group-size 5]
//   pnpm jobs:value-indicators -- --enqueue [--academic-year 2026-27 --min-group-size 5]
// Runs under `ea_app`, writes zero audit events and never prints a live report.
// No authoritative course closure is available for external reporting (D40).
let exitCode = 0;
let usedJobs = false;
try {
  const options = parseValueIndicatorsArgs(process.argv.slice(2));
  if (options.enqueue) {
    usedJobs = true;
    const payload = buildValueIndicatorsJobPayload({
      academicYear: options.academicYear,
      minGroupSize: options.minGroupSize,
    });
    const result = await enqueue(mobilityValueIndicatorsReportJob, payload);
    log("info", "value indicators job queued", {
      job: mobilityValueIndicatorsReportJob.name,
      jobId: result.enqueued ? result.jobId : null,
    });
  } else {
    await generateValueIndicatorsReport({
      academicYear: options.academicYear,
      minGroupSize: options.minGroupSize,
    });
    log("info", "value indicators calculation done");
  }
} catch (error) {
  log("error", "command failed", {
    error: error instanceof Error ? error.name : "unknown",
  });
  exitCode = 1;
} finally {
  if (usedJobs) {
    await closeJobs().catch(() => {});
  }
  await closeDb().catch(() => {});
}
process.exitCode = exitCode;

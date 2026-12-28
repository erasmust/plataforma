import { parseArgs } from "node:util";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { log } from "../log.ts";
import { seedDemo } from "./seed-demo-scenario.ts";

// Usage: pnpm seed:demo -- --email <your local account>
// Builds the student home demo scenario for an existing local account
// (M6-03b). See seed-demo-scenario.ts; it refuses production and any
// database that is not on this machine.
const args = process.argv
  .slice(2)
  .filter((arg, i) => !(i === 0 && arg === "--"));
let exitCode = 0;
try {
  const { values } = parseArgs({
    args,
    options: { email: { type: "string" } },
    strict: true,
  });
  if (!values.email) throw new Error("--email is required");
  const seeded = await seedDemo(values.email);
  log("info", "command done", {
    action: "demo seeded",
    run: seeded.run,
    userId: seeded.userId,
  });
} catch (error) {
  // The message names the refused step, never the email address.
  log("error", "command failed", {
    error: error instanceof Error ? error.name : "unknown",
    message: error instanceof Error ? error.message : null,
  });
  exitCode = 1;
} finally {
  await closeJobs();
  await closeDb();
}
process.exitCode = exitCode;

// Runs in the temporary workspace as a PreToolUse hook. Trust only this file's
// location, never the directory or paths advertised by the model.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

function allowed({ name, args }) {
  if (name === "finish") return true;
  if (name !== "read_file" || typeof args?.Path !== "string") return false;
  const root = realpathSync(dirname(import.meta.dirname));
  const target = resolve(root, args.Path);
  return (
    target.startsWith(root + sep) &&
    realpathSync(target) === target &&
    statSync(target).isFile()
  );
}

let decision = "deny";
try {
  if (allowed(JSON.parse(readFileSync(0, "utf8")).toolCall)) decision = "allow";
} catch {
  // A nonzero exit would make the CLI ignore the hook.
}
console.log(
  JSON.stringify({
    decision,
    reason: decision === "deny" ? "review-policy" : undefined,
  }),
);

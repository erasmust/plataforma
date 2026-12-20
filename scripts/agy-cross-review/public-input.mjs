import { realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";

// Both the hook and stream validator use the same public inputs. Local
// settings, hooks and the process environment must stay outside this set.
export const inputs = ["diff.patch", "criteria.md", "pr-description.md"];

export function publicInput(root, name) {
  if (typeof name !== "string") return false;
  const target = resolve(root, name);
  if (
    !target.startsWith(join(root, "repo") + sep) &&
    !inputs.some((file) => target === join(root, file))
  )
    return false;
  try {
    return realpathSync(target) === target && statSync(target).isFile();
  } catch {
    return false;
  }
}

import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { asset } from "./review.mjs";

export function installPolicy(cwd) {
  const settings = JSON.parse(asset("settings.json"));
  settings.permissions.deny = settings.permissions.deny.map((rule) =>
    rule.replace("<HOME>", homedir),
  );
  settings.permissions.allow = settings.permissions.allow.map((rule) =>
    rule.replace("<CWD>", () => cwd),
  );
  writeFileSync(join(cwd, "settings.json"), JSON.stringify(settings), {
    flag: "wx",
  });

  // The CLI ignores hooks in settings.json. Keep the executable outside repo/.
  const dir = join(cwd, ".agents");
  mkdirSync(dir);
  const guard = join(dir, "guard.mjs");
  writeFileSync(guard, asset("guard.mjs"), { flag: "wx" });
  const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
  const command = `${quote(process.execPath)} ${quote(guard)} || printf '%s' '{"decision":"deny"}'`;
  const hooks = {
    review: { PreToolUse: [{ matcher: ".*", hooks: [{ command }] }] },
  };
  writeFileSync(join(dir, "hooks.json"), JSON.stringify(hooks), { flag: "wx" });
}

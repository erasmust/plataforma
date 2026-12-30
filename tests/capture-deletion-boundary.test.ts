import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const checker = join(
  import.meta.dirname,
  "../scripts/check-capture-deletion.mjs",
);

function check(path: string, code: string) {
  const cwd = mkdtempSync(join(tmpdir(), "ea-boundary-"));
  try {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), code);
    return spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

it.each([
  'import { getCaptureFileStore as get } from "@ea/files"; get().delete(key);',
  'import * as files from "@ea/files"; files.getCaptureFileStore().delete(key);',
  'export { getCaptureFileStore as get } from "@ea/files";',
  'export * from "@ea/files";',
  'const files = await import("@ea/files");',
  'const files = require("@ea/files");',
])("blocks other modules from accessing deletion via %s", (code) => {
  const result = check("apps/worker/src/forbidden.ts", code);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("only sources can import @ea/files deletion");
});

it("looks inside a folder named like a file", () => {
  const inside = (code: string) =>
    check("apps/web/src/app/sw.js/route.ts", code);
  expect(inside('import { getFileStore } from "@ea/files";').status).toBe(0);
  const result = inside('import { getCaptureFileStore } from "@ea/files";');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("apps/web/src/app/sw.js/route.ts");
});

it("fails on a link to a folder, whose files it would not see", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ea-boundary-"));
  try {
    mkdirSync(join(cwd, "elsewhere"));
    mkdirSync(join(cwd, "apps"));
    symlinkSync(join(cwd, "elsewhere"), join(cwd, "apps/linked.js"), "dir");
    const result = spawnSync(process.execPath, [checker], {
      cwd,
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("EISDIR");
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});

it("allows deletion from sources and ordinary storage from other modules", () => {
  expect(
    check(
      "packages/core/sources/src/purge.ts",
      'import { getCaptureFileStore } from "@ea/files"; getCaptureFileStore().delete(key);',
    ).status,
  ).toBe(0);
  expect(
    check(
      "apps/worker/src/smoke.ts",
      'import { getFileStore } from "@ea/files"; getFileStore().exists(key); const map = new Map(); map.delete(key);',
    ).status,
  ).toBe(0);
});

import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { REVIEWED_GRANT_DOCUMENTS } from "../packages/core/sources/src/facts/model.ts";

/**
 * The national register of grants publishes resolutions whose annexes list
 * students. Writing one down to forbid it would publish it, so it goes the
 * other way round: of that register, only the rules and extracts that somebody
 * has read whole may appear, in the files and in the commit messages.
 */
const DOCUMENT = /idDocumento(?:=|%3D)(\d+)/gi;

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 28 });

const unreviewed = (text: string) =>
  [...text.matchAll(DOCUMENT)].filter(
    ([, id = ""]) => !REVIEWED_GRANT_DOCUMENTS.includes(id),
  ).length;

describe("documents that list people", () => {
  it("are recognised in any way of writing their address", () => {
    expect(unreviewed(`x?idDocumento=${1}&y`)).toBe(1);
    expect(unreviewed(`x%3FidDocumento%3D${1}`)).toBe(1);
    expect(unreviewed("idDocumento=1564671")).toBe(0);
  });

  it("are not linked from any file", () => {
    const lines = git(
      "grep",
      "--untracked",
      "-hIiE",
      "idDocumento(=|%3D)[0-9]",
      "--",
      ".",
      // It writes made-up ones to see them refused.
      ":!packages/core/sources/src/facts/model.test.ts",
    );
    expect(unreviewed(lines)).toBe(0);
  });

  it("are not linked from any commit message", () => {
    expect(unreviewed(git("log", "--format=%B"))).toBe(0);
  });
});

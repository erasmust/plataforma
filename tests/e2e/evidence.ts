import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { waitForAnimations } from "./helpers.ts";

const EVIDENCE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IGNORED_REPO_SUBDIRS = [".tmp", "test-results", "playwright-report"];
const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, "..", "..");

export function isValidEvidenceName(name: string): boolean {
  return EVIDENCE_NAME_PATTERN.test(name);
}

/**
 * Resolves a local PNG output path for an opt-in evidence directory.
 * Refuses tracked repository directories so screenshots never enter git.
 */
export function resolveEvidenceOutputPath(
  evidenceDir: string,
  name: string,
  repoRoot: string = DEFAULT_REPO_ROOT,
): string {
  if (!isValidEvidenceName(name)) {
    throw new Error(`Invalid evidence name: "${name}".`);
  }

  const root = resolve(repoRoot);
  const targetDir = resolve(evidenceDir);
  const rel = relative(root, targetDir);
  const insideRepo = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));

  if (insideRepo) {
    const inIgnoredSubdir = IGNORED_REPO_SUBDIRS.some(
      (dir) => rel === dir || rel.startsWith(`${dir}${sep}`),
    );
    if (!inIgnoredSubdir) {
      throw new Error(
        "Evidence directory must be outside the repository or under a gitignored directory (.tmp, test-results, playwright-report).",
      );
    }
  }

  return join(targetDir, `${name}.png`);
}

/**
 * Captures a stable local PNG screenshot for a passing journey using only
 * fictitious test data. Always attaches to Playwright testInfo; optionally
 * copies the PNG to E2E_EVIDENCE_DIR when explicitly requested locally.
 */
export async function captureJourneyEvidence(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  if (!isValidEvidenceName(name)) {
    throw new Error(`Invalid evidence name: "${name}".`);
  }

  await waitForAnimations(page);
  const body = await page.screenshot({ fullPage: true });
  await testInfo.attach(`${name}.png`, {
    body,
    contentType: "image/png",
  });

  const localDir = process.env.E2E_EVIDENCE_DIR?.trim();
  if (localDir) {
    const outputPath = resolveEvidenceOutputPath(localDir, name);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, body);
  }
}

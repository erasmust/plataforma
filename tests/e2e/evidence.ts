import type { Page, TestInfo } from "@playwright/test";
import { waitForAnimations } from "./helpers.ts";

export function isValidEvidenceName(name: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
}

// Only local runs keep these synthetic screenshots. Playwright owns the
// output directory and isolates each test's files, including repeated runs.
export async function captureJourneyEvidence(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  if (!isValidEvidenceName(name)) {
    throw new Error(`Invalid evidence name: "${name}".`);
  }
  if (process.env.CI) return;
  await waitForAnimations(page);
  const filename = `${name}.png`;
  const path = testInfo.outputPath(filename);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(filename, { path, contentType: "image/png" });
}

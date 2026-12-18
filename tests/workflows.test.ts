import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const rootDir = join(import.meta.dirname, "..");
const workflowsDir = join(rootDir, ".github", "workflows");

const workflowFiles = readdirSync(workflowsDir)
  .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
  .sort();

const pinnedActionPattern = /^[^@\s]+@[0-9a-f]{40}\s+#\s+v\d+/;

describe("GitHub Actions security (S-12)", () => {
  it("finds workflow files to check", () => {
    expect(workflowFiles.length).toBeGreaterThan(0);
  });

  it.each(workflowFiles)(
    "%s pins every action to a full commit SHA with a version comment",
    (file) => {
      const content = readFileSync(join(workflowsDir, file), "utf8");
      const usesValues = content
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => !line.startsWith("#"))
        .map((line) => line.match(/^(?:-\s+)?uses:\s*(.+)$/)?.[1]?.trim())
        .filter((value): value is string => Boolean(value))
        .filter((value) => !value.startsWith("./"));

      expect(usesValues.length).toBeGreaterThan(0);
      for (const value of usesValues) {
        expect(value, `unpinned action in ${file}: ${value}`).toMatch(
          pinnedActionPattern,
        );
      }
    },
  );

  it.each(workflowFiles)(
    "%s only acts on workflow_run events pushed to this repository",
    (file) => {
      const content = readFileSync(join(workflowsDir, file), "utf8");
      if (!/^\s*workflow_run:/m.test(content)) return;

      // The `branches` filter matches the branch NAME, which a fork controls.
      expect(content).toContain("github.event.workflow_run.event == 'push'");
      expect(content).toContain(
        "github.event.workflow_run.head_repository.full_name == github.repository",
      );
    },
  );

  it("gates every deploy job behind the guarded image job", () => {
    const content = readFileSync(join(workflowsDir, "deploy.yml"), "utf8");
    const jobs = content.split(/\n(?= {2}[a-z][\w-]*:\n)/).slice(1);
    const byName = new Map(
      jobs.map((job) => [job.match(/^ {2}([\w-]+):/)?.[1] ?? "", job]),
    );

    // Job-level `if:` only, without comment lines. Step-level conditions
    // (such as the firewall cleanup's `always()`) are indented deeper.
    const jobIf = (job: string) =>
      (job.match(/^ {4}if:.*(?:\n {6}.*)*/m)?.[0] ?? "")
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join(" ");

    // Every guard condition must sit in the same &&-chain as the
    // workflow_run check, inside the image job's own `if:`.
    const imageIf = jobIf(byName.get("image") ?? "");
    const workflowRunBranch =
      imageIf.match(/\(\s*github\.event_name == 'workflow_run'[^)]*\)/)?.[0] ??
      "";
    expect(workflowRunBranch).not.toContain("||");
    for (const condition of [
      "github.event.workflow_run.conclusion == 'success'",
      "github.event.workflow_run.event == 'push'",
      "github.event.workflow_run.head_branch == 'main'",
      "github.event.workflow_run.head_repository.full_name == github.repository",
    ]) {
      expect(workflowRunBranch, condition).toContain(condition);
    }

    for (const [name, job] of byName) {
      if (name === "image" || !job.includes("environment: pruebas")) continue;
      expect(job, `${name} must depend on the image job`).toMatch(
        /needs:\s*(?:image|\[[^\]]*\bimage\b[^\]]*\])/,
      );
      // A status function or an alternative would let the job run even
      // when the guarded image job was skipped.
      expect(jobIf(job), `${name} must not bypass the image job`).not.toMatch(
        /\|\||always\(\)|cancelled\(\)|failure\(\)|success\(\)/,
      );
    }
  });

  it("configures Dependabot for GitHub Actions, npm and Docker", () => {
    const config = readFileSync(
      join(rootDir, ".github", "dependabot.yml"),
      "utf8",
    );
    expect(config).toContain('package-ecosystem: "github-actions"');
    expect(config).toContain('package-ecosystem: "npm"');
    expect(config).toContain('package-ecosystem: "docker"');
  });
});

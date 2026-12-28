import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const rootDir = join(import.meta.dirname, "..");
const workflowsDir = join(rootDir, ".github", "workflows");

const workflowFiles = readdirSync(workflowsDir)
  .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
  .sort();

const pinnedActionPattern = /^[^@\s]+@[0-9a-f]{40}\s+#\s+v\d+/;

type Step = {
  uses?: string;
  with?: Record<string, unknown>;
  run?: string;
  env?: Record<string, string>;
};
type Job = {
  name?: string;
  steps: Step[];
  permissions?: unknown;
  strategy?: unknown;
};

/** A GitHub Actions expression, as written in a workflow. */
const expression = (code: string) => `$\{{ ${code} }}`;

function readWorkflow(file: string) {
  return parse(readFileSync(join(workflowsDir, file), "utf8"), {
    maxAliasCount: 0,
  }) as {
    name: string;
    on: Record<string, unknown>;
    permissions?: unknown;
    jobs: Record<string, Job>;
  };
}

describe("Workflow safeguards (S-25)", () => {
  const readOnly = { contents: "read" };
  const azure = { ...readOnly, "id-token": "write" };
  const grants = {
    "admin-team-role.yml": { "team-role": azure },
    "backup-restore-drill.yml": { drill: azure },
    "ci.yml": { checks: undefined, ci: undefined, e2e: undefined },
    "deploy.yml": {
      image: { ...readOnly, packages: "write" },
      deploy: azure,
      worker: azure,
    },
    "pr-body.yml": { "pr-body": undefined },
    "worker-watch.yml": { check: { ...azure, issues: "write" } },
  };

  it("accounts for the permissions of every workflow", () => {
    expect(workflowFiles).toEqual(Object.keys(grants).sort());
  });

  it.each(Object.entries(grants))(
    "%s limits permissions and prevents privileged PR triggers",
    (file, jobs) => {
      const flow = readWorkflow(file);
      expect(flow.on).toBeTypeOf("object");
      expect(Array.isArray(flow.on)).toBe(false);
      expect(flow.on).not.toHaveProperty("pull_request_target");
      const required = file === "ci.yml" || file === "pr-body.yml";
      expect(flow.permissions).toStrictEqual(required ? readOnly : {});
      expect(Object.keys(flow.jobs).sort()).toEqual(Object.keys(jobs).sort());
      for (const [id, grant] of Object.entries(jobs)) {
        expect(flow.jobs[id]?.permissions, id).toStrictEqual(grant);
      }
    },
  );

  it.each(workflowFiles)(
    "%s pins actions and disables credential persistence on each checkout",
    (file) => {
      for (const [id, job] of Object.entries(readWorkflow(file).jobs)) {
        const actions = job.steps.flatMap((step) => (step.uses ? [step] : []));
        for (const step of actions) {
          if (!step.uses?.startsWith("./")) {
            expect(step.uses).toMatch(/^[^@\s]+@[0-9a-f]{40}$/);
          }
        }
        const checkouts = actions.filter((step) =>
          step.uses?.toLowerCase().startsWith("actions/checkout@"),
        );
        // The final ci job only reads the results of the others.
        if (
          file !== "worker-watch.yml" &&
          !(file === "ci.yml" && id === "ci")
        ) {
          expect(checkouts.length).toBeGreaterThan(0);
        }
        for (const step of checkouts) {
          expect(step.with?.["persist-credentials"]).toBe(false);
        }
      }
    },
  );

  /** Commands of a job in which nothing can be skipped or fail unnoticed. */
  function strictCommands(job: Job) {
    expect(job).not.toHaveProperty("if");
    expect(job).not.toHaveProperty("needs");
    expect(job).not.toHaveProperty("continue-on-error");
    expect(job).not.toHaveProperty("defaults");
    return job.steps.flatMap((step) => {
      if (step.uses?.startsWith("actions/upload-artifact@")) return [];
      expect(step).not.toHaveProperty("if");
      expect(step).not.toHaveProperty("continue-on-error");
      expect(step).not.toHaveProperty("shell");
      return step.run ? [step.run] : [];
    });
  }

  it("ci always runs every check on the required events", () => {
    const flow = readWorkflow("ci.yml");
    expect(flow.name).toBe("ci");
    expect(flow).not.toHaveProperty("defaults");
    expect(flow.on).toStrictEqual({
      pull_request: null,
      push: { branches: ["main"] },
    });
    expect(strictCommands(flow.jobs.checks)).toEqual(
      expect.arrayContaining([
        "pnpm exec biome ci .",
        "pnpm typecheck",
        "pnpm check:boundaries",
        "pnpm test",
        "pnpm db:migrate",
        "pnpm test:integration",
        "pnpm build",
      ]),
    );
    // The number of shards comes from the matrix, so none can be left out.
    expect(flow.jobs.e2e.strategy).toStrictEqual({
      "fail-fast": false,
      matrix: { shard: [1, 2] },
    });
    expect(strictCommands(flow.jobs.e2e)).toContain(
      `pnpm test:e2e --shard=${expression("matrix.shard")}/${expression("strategy.job-total")}`,
    );
  });

  it("the required ci check only passes when every job succeeds", () => {
    const { ci, ...others } = readWorkflow("ci.yml").jobs;
    const [step] = ci.steps;
    // Only one job may carry the name of the required check.
    expect(Object.values(others).map((job) => job.name)).toEqual([
      "checks",
      `e2e (${expression("matrix.shard")})`,
    ]);
    // Without always(), a failed job would skip this one, and GitHub accepts
    // a skipped required check.
    expect(ci).toStrictEqual({
      name: "ci",
      needs: Object.keys(others),
      if: expression("always()"),
      "runs-on": "ubuntu-latest",
      "timeout-minutes": 5,
      steps: [
        {
          name: "Require every job to succeed",
          env: Object.fromEntries(
            Object.keys(others).map((id) => [
              id.toUpperCase(),
              expression(`needs.${id}.result`),
            ]),
          ),
          run: expect.any(String),
        },
      ],
    });
    // GitHub runs the step with `bash -e`.
    const passes = (CHECKS: string, E2E: string) =>
      spawnSync("bash", ["-e", "-c", step.run ?? ""], {
        env: { PATH: process.env.PATH, CHECKS, E2E },
      }).status === 0;
    expect(passes("success", "success")).toBe(true);
    for (const result of ["failure", "cancelled", "skipped", ""]) {
      expect(passes(result, "success"), `checks ${result}`).toBe(false);
      expect(passes("success", result), `e2e ${result}`).toBe(false);
    }
  });

  it("pr-body always runs on the required events", () => {
    const flow = readWorkflow("pr-body.yml");
    expect(flow.name).toBe("pr-body");
    expect(flow.on).toStrictEqual({
      pull_request: { types: ["opened", "edited", "synchronize", "reopened"] },
    });
    const job = flow.jobs["pr-body"];
    expect(job.name ?? "pr-body").toBe("pr-body");
    expect(strictCommands(job)).toContain("node scripts/check-pr-body.mjs");
  });

  it("keeps deployment tied to CI completion on main", () => {
    expect(readWorkflow("deploy.yml").on).toStrictEqual({
      workflow_run: {
        workflows: ["ci"],
        types: ["completed"],
        branches: ["main"],
      },
      workflow_dispatch: null,
    });
  });
});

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

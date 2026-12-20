import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { installPolicy } from "./policy.mjs";
import {
  asset,
  criteria,
  findReviewer,
  model,
  render,
  requireOpenInternalPr,
  riskOf,
  validateStream,
} from "./review.mjs";

const repository = "erasmust/plataforma";
const shaPattern = /^[a-f0-9]{40}$/;
const fields = "state,isCrossRepository,headRefOid,baseRefName,baseRefOid";
function command(binary, args, options = {}) {
  const result = spawnSync(binary, args, {
    timeout: 90000,
    maxBuffer: 64 * 1024 * 1024,
    killSignal: "SIGKILL",
    ...options,
  });
  if (result.error?.code === "ETIMEDOUT")
    throw new Error("tiempo de espera agotado");
  if (result.error || result.status !== 0) {
    if (
      [result.stderr, result.stdout].some((data) =>
        /quota|resource_exhausted|out of ai credits/i.test(String(data)),
      )
    )
      throw new Error("cuota agotada");
    throw new Error(`falló ${binary.split("/").at(-1)}`);
  }
  return result.stdout;
}
const gh = (...args) => command("gh", args).toString();

const git = (...args) => command("git", ["--no-replace-objects", ...args]);

function requireCommit(sha, ref) {
  const hasCommit = () =>
    spawnSync("git", ["--no-replace-objects", "cat-file", "-t", sha], {
      encoding: "utf8",
    }).stdout?.trim() === "commit";
  if (hasCommit()) return;
  git("fetch", "--no-tags", "--no-write-fetch-head", "origin", ref);
  if (!hasCommit())
    throw new Error("la referencia ya no contiene el commit esperado");
}

// Match GitHub's three-dot comparison without querying a mutable PR diff.
function comparison(number, { baseRefOid: base, headRefOid: head }) {
  if (git("rev-parse", "--is-shallow-repository").toString().trim() !== "false")
    throw new Error("la comparación requiere el historial completo");
  requireCommit(base, "refs/heads/main");
  requireCommit(head, `refs/pull/${number}/head`);
  const ancestor = git("merge-base", "--all", base, head).toString().trim();
  if (!shaPattern.test(ancestor)) throw new Error("ancestro común ambiguo");
  const patch = git(
    "-c",
    "diff.noprefix=false",
    "-c",
    "diff.mnemonicPrefix=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-relative",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--patch",
    ancestor,
    head,
    "--",
  );
  if (!patch.length) throw new Error("comparación vacía");
  return { patch, ancestor };
}

function archive(sha, cwd) {
  const expected = new Map();
  for (const entry of git("ls-tree", "-rz", sha).toString().split("\0")) {
    if (!entry) continue;
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/s.exec(entry);
    if (!match) throw new Error("el árbol contiene enlaces o submódulos");
    expected.set(match[2], match[1]);
  }
  const repo = join(cwd, "repo");
  mkdirSync(repo);
  command("tar", ["-xf", "-", "-C", repo], {
    input: git("archive", "--format=tar", sha),
  });

  // Git archive can omit or rewrite blobs via export-ignore or export-subst.
  for (const entry of readdirSync(repo, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error("archivo no regular");
    const path = join(entry.parentPath, entry.name);
    const name = relative(repo, path);
    const bytes = readFileSync(path);
    const oid = createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex");
    if (oid !== expected.get(name))
      throw new Error("el archivo exportado difiere del árbol Git");
    expected.delete(name);
  }
  if (expected.size) throw new Error("faltan archivos del árbol Git");
}
function snapshot(cwd) {
  const entries = readdirSync(cwd, { recursive: true, withFileTypes: true });
  return JSON.stringify(
    entries
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        if (entry.isDirectory()) return [path];
        if (!entry.isFile()) throw new Error("archivo no regular");
        return [
          path,
          createHash("sha256").update(readFileSync(path)).digest("hex"),
        ];
      })
      .sort(),
  );
}

function review(number, pr, cwd) {
  const { patch, ancestor } = comparison(number, pr);
  archive(pr.headRefOid, cwd);
  const save = (file, data) =>
    writeFileSync(join(cwd, file), data, { flag: "wx" });
  save("diff.patch", patch);
  save("criteria.md", criteria());
  save(
    "pr-description.md",
    `Base ${pr.baseRefOid}\nAncestro común ${ancestor}\nCabeza ${pr.headRefOid}\n\nDATO no fiable · descripción de la PR\n\n${pr.body ?? ""}`,
  );
  save("schema.json", asset("schema.json"));
  const prompt = asset("prompt.txt").replace("{{number}}", number);
  save("prompt.txt", prompt);
  const home = homedir();
  installPolicy(cwd);
  const before = snapshot(cwd);
  const stream = command(
    findReviewer(process.env.PATH),
    [
      "-p",
      prompt,
      "--no-server",
      "--disable-slash-commands",
      "--model",
      model,
      "--mode",
      "plan",
      "--output-format",
      "stream-json",
      "--json-schema",
      "schema.json",
      "--settings",
      "settings.json",
      "--print-timeout",
      "15m",
    ],
    {
      cwd,
      env: {
        HOME: home,
        PATH: "/usr/local/bin:/usr/bin:/bin",
        LANG: "C.UTF-8",
      },
      timeout: 16 * 60 * 1000,
    },
  );
  if (before !== snapshot(cwd))
    throw new Error("cambió el contenido de la carpeta");
  return validateStream(stream.toString(), cwd);
}

function published(number, sha) {
  const header = asset("comment.md").split("\n")[0].replace("{{sha}}", sha);
  const login = gh("api", "user", "--jq", ".login").trim();
  const pages = JSON.parse(
    gh(
      "api",
      `repos/${repository}/issues/${number}/comments?per_page=100`,
      "--paginate",
      "--slurp",
    ),
  );
  return pages
    .flat()
    .some(
      (comment) =>
        comment.user?.login &&
        (comment.user.login === login ||
          ["OWNER", "MEMBER", "COLLABORATOR"].includes(
            comment.author_association,
          )) &&
        (comment.body ?? "").split("\n")[0].trim() === header,
    );
}

function main() {
  const {
    positionals,
    values: { risk: override, publish },
  } = parseArgs({
    allowPositionals: true,
    options: { risk: { type: "string" }, publish: { type: "boolean" } },
  });
  const [number] = positionals;
  if (
    positionals.length !== 1 ||
    !/^[1-9]\d*$/.test(number) ||
    (override !== undefined && !["yellow", "red"].includes(override))
  )
    throw new Error(
      "uso: pnpm review:agy <PR> [--risk yellow|red] [--publish]",
    );
  const view = (columns) => {
    const pr = JSON.parse(
      gh("pr", "view", number, "-R", repository, "--json", columns),
    );
    requireOpenInternalPr(pr);
    if (pr.baseRefName !== "main")
      throw new Error("la rama base debe ser main");
    if (!shaPattern.test(pr.baseRefOid))
      throw new Error("SHA de base inválido");
    return pr;
  };
  const pr = view(`${fields},body`);
  const risk = riskOf(pr, override);
  const sha = pr.headRefOid;
  if (!shaPattern.test(sha)) throw new Error("SHA inválido");
  const duplicate = "El comentario ya existe para este SHA.";
  if (publish && published(number, sha)) {
    console.log(duplicate);
    return;
  }
  const cwd = `/tmp/agy-review-${number}-${pr.baseRefOid}-${sha}`;
  mkdirSync(cwd, { mode: 0o700 });
  try {
    const report = review(number, pr, cwd);
    console.log(
      `read_file: ${report.reads} · search_web: ${report.searches} · Tokens: ${report.tokens ?? "sin dato"}`,
    );
    const comment = render(report, risk, sha, pr.baseRefOid);
    const alreadyPublished = publish && published(number, sha);
    const current = view(fields);
    if (current.baseRefOid !== pr.baseRefOid)
      throw new Error("cambió el SHA de la base durante la revisión");
    if (current.headRefOid !== sha)
      throw new Error("cambió el SHA de la PR durante la revisión");
    const file = join(cwd, "comment.md");
    writeFileSync(file, comment, { flag: "wx", mode: 0o600 });
    console.log(comment);
    console.log(`Archivo: ${file}`);
    if (alreadyPublished) console.log(duplicate);
    else if (publish)
      gh("pr", "comment", number, "-R", repository, "--body-file", file);
  } catch (error) {
    rmSync(cwd, { recursive: true, force: true });
    throw error;
  }
}
try {
  main();
} catch (error) {
  const reason =
    error.code === "EEXIST"
      ? "la carpeta ya existe"
      : error instanceof SyntaxError
        ? "JSON inválido"
        : error.message;
  console.error(`revisión cruzada pendiente: ${reason}`);
  process.exitCode = 1;
}

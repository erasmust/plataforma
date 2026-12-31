import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  COUNTRY_COSTS_FILE,
  checkQuotes,
  coverageOf,
  FACT_BASE,
  factBaseProblems,
  fileNameOf,
  importCountryCosts,
  importResearch,
  indexSource,
  isCountryCosts,
  renewQuotes,
  SURVEY_LICENSE_PAGE,
} from "@ea/sources";

const HELP = `Fichas de destino. Guion completo en CONTRIBUTING.md.
  pnpm facts:import <archivo.json...> [--write]   comprueba, y con --write guarda
  pnpm facts:check [--scope city:bolonia] [--json] abre las fuentes y busca las citas
      --renew                                     pone fecha de hoy a las que siguen igual
  pnpm facts:coverage [--course 2027-28] [--json]  qué hay, qué falta y qué caduca
`;
const REPO_DIR = resolve(import.meta.dirname, "../../../..");
const DATA_DIR = join(REPO_DIR, "packages/core/sources/src/facts/data");
const say = (line = "") => process.stdout.write(`${line}\n`);
const today = new Date().toISOString().slice(0, 10);

function saveBase(base: typeof FACT_BASE): void {
  const save = (name: string, value: unknown) =>
    writeFileSync(
      join(DATA_DIR, name),
      typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`,
    );
  for (const file of base.files)
    if (!FACT_BASE.files.includes(file)) save(fileNameOf(file.scope), file);
  for (const adapted of base.adapted) save(COUNTRY_COSTS_FILE, adapted);
  save("datasets.json", base.datasets);
  const names = base.files.map((f) => fileNameOf(f.scope));
  if (base.adapted.length) names.push(COUNTRY_COSTS_FILE);
  save("index.ts", indexSource(names));
  execFileSync("pnpm", ["exec", "biome", "check", "--write", DATA_DIR], {
    cwd: REPO_DIR,
    stdio: "pipe",
  });
}

const scopeNameOf = (file: unknown) =>
  String((file as { ambito?: unknown } | null)?.ambito ?? "sin ámbito");

/** Every source is read before anything is written, and all or nothing. */
function runImport(paths: string[], write: boolean): boolean {
  if (!paths.length) throw new Error(HELP);
  let base = FACT_BASE;
  let refused = 0;
  for (const path of paths) {
    // pnpm runs this from apps/worker, not from where it was called.
    const file = resolve(process.env.INIT_CWD ?? process.cwd(), path);
    const input: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (isCountryCosts(input)) {
      if (!SURVEY_LICENSE_PAGE)
        throw new Error(
          `${path}: falta la página donde consta la licencia de EUROSTUDENT (SURVEY_LICENSE_PAGE)`,
        );
      const result = importCountryCosts(input, base, today);
      say(
        `${path} · gasto medio por país: ${result.added} estimaciones, ${result.refused.length} rechazadas`,
      );
      for (const { id, problems } of result.refused)
        say(`  ✗ ${id}: ${problems.join("; ")}`);
      refused += result.refused.length;
      base = result.base;
      continue;
    }
    const result = importResearch(input, base, today);
    say(
      `${path} · ${scopeNameOf(input)}: ${result.added.length} nuevos, ${result.replaced.length} cambiados, ${result.unchanged.length} iguales, ${result.refused.length} rechazados`,
    );
    for (const { id, problems } of result.refused)
      say(`  ✗ ${id}: ${problems.join("; ")}`);
    refused += result.refused.length;
    base = result.base;
  }
  const problems = factBaseProblems(base, today);
  if (problems.length) throw new Error(problems.join("\n"));
  if (!write) {
    say("Nada se ha guardado. Repite con --write para guardar lo válido.");
    return refused === 0;
  }
  saveBase(base);
  say("Guardado. Mira el cambio con git diff antes de abrir la PR.");
  return refused === 0;
}

async function runCheck(
  scope: string | undefined,
  json: boolean,
  renew: boolean,
) {
  const files = FACT_BASE.files.filter((f) => !scope || f.scope === scope);
  if (scope && !files.length) throw new Error(`No hay datos de ${scope}`);
  const checks = await checkQuotes(files, {
    onPage: (url, done, total) =>
      process.stderr.write(`[${done}/${total}] ${url}\n`),
  });
  const of = (status: string) => checks.filter((c) => c.status === status);
  if (json) say(JSON.stringify(checks, null, 2));
  else {
    say(
      `${of("found").length} citas siguen igual, ${of("changed").length} han cambiado, ${of("unreadable").length} no se pueden leer`,
    );
    for (const c of of("changed"))
      say(`  CAMBIÓ ${c.scope} · ${c.id}\n    ${c.url}\n    «${c.quote}»`);
    for (const c of of("unreadable"))
      say(`  NO SE LEE (${c.reason}) ${c.scope} · ${c.id}\n    ${c.url}`);
    const records = files.flatMap((f) =>
      f.facts.filter((fact) => fact.evidence.some((e) => e.kind === "record")),
    ).length;
    if (records)
      say(
        `${records} datos salen de conjuntos abiertos: se renuevan con su guion, aquí no se abren`,
      );
  }
  if (renew) {
    const renewed = renewQuotes(files, checks, today);
    const count = renewed.filter((file) => !files.includes(file)).length;
    saveBase({
      ...FACT_BASE,
      files: FACT_BASE.files.map(
        (file) => renewed.find((f) => f.scope === file.scope) ?? file,
      ),
    });
    process.stderr.write(
      `Fechas renovadas en ${count} archivos. Lo que nombra un curso o un día no se renueva solo.\n`,
    );
  }
  return of("changed").length === 0;
}

function runCoverage(course: string, json: boolean): void {
  const report = coverageOf(FACT_BASE, { course, today });
  if (json) {
    say(JSON.stringify(report, null, 2));
    return;
  }
  say(
    `Curso ${course}, a ${today}. «~» es solo estimación; «?», buscado y no publicado.`,
  );
  for (const { name, scope, origin, topics } of report.destinations) {
    say(`\n${name} (${scope})${origin ? ` desde ${origin}` : ""}`);
    for (const t of topics)
      say(
        `  ${t.label.padEnd(12)} ${t.published}/${t.asked}${t.estimated ? ` ~${t.estimated}` : ""}${t.notFound ? ` ?${t.notFound}` : ""}`,
      );
  }
  say("\nQué investigar, primero lo que sirve a más destinos");
  for (const item of report.next)
    say(
      `  ${item.serves}× ${item.name} · ${item.label} (${item.question})${item.reason === "expired" ? " · caducado" : ""}`,
    );
  if (report.byHand.length) say("\nLo tiene que leer una persona");
  for (const item of report.byHand)
    say(`  ${item.scope} · ${item.id}: ${item.where}`);
  say("\nCaducado o a menos de 60 días");
  for (const item of report.expiring)
    say(
      `  ${item.on} ${item.scope} · ${item.id}${item.expired ? " · CADUCADO" : ""}`,
    );
  if (!report.expiring.length) say("  Nada");
}

/** From September on, the course that students prepare is the next one. */
function nextCourse(): string {
  const [year = 0, month = 0] = today.split("-").map(Number);
  const start = month >= 9 ? year + 1 : year;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

try {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    allowPositionals: true,
    options: {
      write: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      scope: { type: "string" },
      course: { type: "string" },
      renew: { type: "boolean", default: false },
    },
  });
  const [command, ...paths] = positionals;
  let ok = true;
  if (command === "import") ok = runImport(paths, values.write);
  else if (command === "check")
    ok = await runCheck(values.scope, values.json, values.renew);
  else if (command === "coverage")
    runCoverage(values.course ?? nextCourse(), values.json);
  else throw new Error(HELP);
  if (!ok) process.exitCode = 1;
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : "No se pudo completar"}\n`,
  );
  process.exitCode = 1;
}

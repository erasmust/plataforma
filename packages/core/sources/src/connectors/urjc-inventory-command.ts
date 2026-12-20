import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { decodeHtmlBytes } from "../extraction/html-parser.ts";
import { politeHttpRequest } from "../http-polite.ts";
import { HostRateLimiter } from "../rate-limiter.ts";
import { discoverUrjcGuides, URJC_MIN_INTERVAL_SECONDS } from "./urjc.ts";
import {
  buildUrjcInventoryListing,
  buildUrjcSharedGuideManifest,
  parseUrjcDegreeDetail,
  parseUrjcDegreeDirectory,
  parseUrjcPortalPlans,
  reconcileUrjcPlans,
  URJC_DIRECTORY_URLS,
  URJC_PORTAL_URL,
  type UrjcDegreeDetail,
  type UrjcDirectoryEntry,
  type UrjcDoubleDegreeSubject,
  type UrjcListing,
  type UrjcPortalPlan,
  withCheckpointRelation,
} from "./urjc-inventory.ts";

const ACADEMIC_YEAR = "2026-27";
const SOURCE_HOSTS = new Set(["www.urjc.es", "servicios.urjc.es"]);
const HELP = `Inventario URJC (FU-01, 2026/27)
  node --experimental-transform-types packages/core/sources/src/connectors/urjc-inventory-command.ts --output-dir <ruta privada>
  [--phase directory|plans|all] [--max-details N] [--max-plans N] [--offline]

Usa una sola ruta privada por operación para reanudar y conservar la cadencia.
El modo offline reconstruye los resultados a partir de los recibos saneados.
`;

function limit(value: string | undefined, flag: string): number {
  if (value === undefined) return Number.POSITIVE_INFINITY;
  if (!/^\d{1,4}$/u.test(value))
    throw new Error(`Límite inválido para ${flag}`);
  return Number(value);
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function writeJson(path: string, value: unknown): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

class InventoryRateLimiter extends HostRateLimiter {
  constructor(private readonly root: string) {
    super();
  }

  override async waitForSlot(
    host: string,
    intervalMs: number,
  ): Promise<number> {
    if (!SOURCE_HOSTS.has(host))
      throw new Error("Servidor fuera del ámbito URJC");
    const started = Date.now();
    const clock = join(this.root, `${host}.clock`);
    const previous = existsSync(clock)
      ? Number(readFileSync(clock, "utf8"))
      : 0;
    if (!Number.isFinite(previous))
      throw new Error("Recibo de cadencia inválido");
    const next =
      previous + Math.max(intervalMs, URJC_MIN_INTERVAL_SECONDS * 1000);
    while (Date.now() < next) await sleep(next - Date.now());
    writeFileSync(clock, String(Date.now()), { mode: 0o600 });
    return Date.now() - started;
  }
}

async function fetchInventoryHtml(url: string, rateLimiter: HostRateLimiter) {
  const result = await politeHttpRequest({
    url,
    rateLimiter,
    minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
    maxRedirects: 0,
    maxBytes: 5_000_000,
  });
  if (result.outcome !== "ok") return result;
  return {
    ...result,
    sha256: createHash("sha256").update(result.bytes).digest("hex"),
    html: decodeHtmlBytes(result.bytes, result.contentType, "utf-8"),
  };
}

type SavedDirectory = ReturnType<typeof parseUrjcDegreeDirectory> & {
  retrievedAt: string;
  sha256: string;
};
type SavedDetail = {
  detail: UrjcDegreeDetail | null;
  error?: string;
  retrievedAt: string;
  sha256?: string;
};
type SavedListing = {
  listing: UrjcListing;
  subjects: UrjcDoubleDegreeSubject[];
  outcome: string;
  checkedAt: string;
};

async function run(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "output-dir": { type: "string" },
      phase: { type: "string", default: "all" },
      "max-details": { type: "string" },
      "max-plans": { type: "string" },
      offline: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  if (
    !values["output-dir"] ||
    !["directory", "plans", "all"].includes(values.phase)
  ) {
    throw new Error(HELP);
  }
  const maxDetails = limit(values["max-details"], "--max-details");
  const maxPlans = limit(values["max-plans"], "--max-plans");
  const root = resolve(values["output-dir"]);
  mkdirSync(root, { mode: 0o700, recursive: true });
  if (statSync(root).mode & 0o077)
    throw new Error("La ruta del inventario debe ser privada (0700)");
  const marker = join(root, "inventory.lock");
  let descriptor: number;
  try {
    descriptor = openSync(marker, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(
        "Existe inventory.lock. Comprueba que el PID ya no se ejecuta antes de retirarlo",
      );
    }
    throw error;
  }
  const signal = new AbortController();
  const stop = () => signal.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    writeFileSync(descriptor, `${process.pid}\n`);
    await inventory(root, {
      readDirectory: !values.offline && values.phase !== "plans",
      readPlans: !values.offline && values.phase !== "directory",
      maxDetails,
      maxPlans,
      signal: signal.signal,
    });
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    closeSync(descriptor);
    rmSync(marker);
  }
}

async function inventory(
  root: string,
  options: {
    readDirectory: boolean;
    readPlans: boolean;
    maxDetails: number;
    maxPlans: number;
    signal: AbortSignal;
  },
): Promise<void> {
  const rateLimiter = new InventoryRateLimiter(root);
  const entries: UrjcDirectoryEntry[] = [];
  const offers: SavedDirectory["offer"] = [];
  const details = new Map<string, UrjcDegreeDetail>();
  const incidents: { url: string; reason: string }[] = [];
  const directoryFiles = Object.entries(URJC_DIRECTORY_URLS) as [
    keyof typeof URJC_DIRECTORY_URLS,
    string,
  ][];
  for (const [type, url] of directoryFiles) {
    const path = join(root, `${type}.json`);
    if (!existsSync(path) && options.readDirectory && !options.signal.aborted) {
      const result = await fetchInventoryHtml(url, rateLimiter);
      if (result.outcome === "ok") {
        const parsed = parseUrjcDegreeDirectory(result.html, type);
        if (parsed.entries.length === 0)
          throw new Error(`El directorio ${type} no pudo interpretarse`);
        writeJson(path, {
          ...parsed,
          retrievedAt: new Date().toISOString(),
          sha256: result.sha256,
        });
      } else {
        incidents.push({ url, reason: result.errorCode });
      }
    }
    if (existsSync(path)) {
      const saved = readJson<SavedDirectory>(path);
      entries.push(...saved.entries);
      offers.push(...saved.offer);
    }
  }

  const detailsDir = join(root, "details");
  mkdirSync(detailsDir, { mode: 0o700, recursive: true });
  let detailReads = 0;
  for (const entry of entries) {
    if (entry.external) continue;
    const url = new URL(entry.url);
    if (url.origin !== new URL(URJC_DIRECTORY_URLS[entry.type]).origin)
      continue;
    const path = join(
      detailsDir,
      `${createHash("sha256").update(entry.url).digest("hex")}.json`,
    );
    if (
      !existsSync(path) &&
      options.readDirectory &&
      detailReads < options.maxDetails &&
      !options.signal.aborted
    ) {
      detailReads += 1;
      const result = await fetchInventoryHtml(entry.url, rateLimiter);
      if (result.outcome === "ok") {
        writeJson(path, {
          detail: parseUrjcDegreeDetail(result.html, entry.url),
          retrievedAt: new Date().toISOString(),
          sha256: result.sha256,
        });
      } else {
        incidents.push({ url: entry.url, reason: result.errorCode });
        if (
          result.outcome !== "failed" ||
          result.httpStatus === 404 ||
          result.httpStatus === 410
        ) {
          writeJson(path, {
            detail: null,
            retrievedAt: new Date().toISOString(),
            error: result.errorCode,
          });
        }
      }
    }
    if (existsSync(path)) {
      const saved = readJson<SavedDetail>(path);
      if (saved.detail) details.set(entry.url, saved.detail);
      else if (saved.error)
        incidents.push({ url: entry.url, reason: saved.error });
    }
  }

  const portalPath = join(root, "portal-plans.json");
  if (!existsSync(portalPath) && options.readPlans && !options.signal.aborted) {
    const result = await fetchInventoryHtml(URJC_PORTAL_URL, rateLimiter);
    if (result.outcome === "ok") {
      writeJson(portalPath, {
        plans: parseUrjcPortalPlans(result.html, ACADEMIC_YEAR),
        retrievedAt: new Date().toISOString(),
        sha256: result.sha256,
      });
    } else {
      incidents.push({ url: URJC_PORTAL_URL, reason: result.errorCode });
    }
  }
  const portal = existsSync(portalPath)
    ? readJson<{ plans: UrjcPortalPlan[] }>(portalPath).plans
    : [];
  const reconciled = reconcileUrjcPlans(entries, details, portal);
  const listingsDir = join(root, "listings");
  mkdirSync(listingsDir, { mode: 0o700, recursive: true });
  let planReads = 0;
  for (const candidate of reconciled.candidates) {
    const path = join(listingsDir, `${candidate.planCode}.json`);
    const existing = existsSync(path)
      ? readJson<SavedListing>(path)
      : undefined;
    if (existing && existing.outcome !== "failed") continue;
    if (
      !options.readPlans ||
      options.signal.aborted ||
      planReads >= options.maxPlans
    )
      continue;
    planReads += 1;
    const result = await discoverUrjcGuides({
      academicYear: ACADEMIC_YEAR,
      planCode: candidate.planCode,
      onlyFinalized: false,
      maxRedirects: 0,
      rateLimiter,
    });
    writeJson(path, {
      ...buildUrjcInventoryListing(candidate, ACADEMIC_YEAR, result),
      outcome: result.outcome,
      checkedAt: new Date().toISOString(),
    });
  }
  const listings = readdirSync(listingsDir)
    .filter((name) => /^\d{4,12}\.json$/u.test(name))
    .map((name) => readJson<SavedListing>(join(listingsDir, name)));
  const byPlanCode = new Map(
    listings.map((row) => [row.listing.planCode, row.subjects]),
  );
  const doubles = new Map<string, UrjcDoubleDegreeSubject[]>();
  for (const candidate of reconciled.candidates) {
    const subjects = byPlanCode.get(candidate.planCode);
    if (
      subjects &&
      candidate.entries.every((entry) => entry.type === "double_degree")
    ) {
      doubles.set(candidate.planCode, subjects);
    }
  }
  const candidateByCode = new Map(
    reconciled.candidates.map((candidate) => [candidate.planCode, candidate]),
  );
  // Receipts stay untouched: the relation is resolved only for the manifest.
  const { version, plans, shared } = buildUrjcSharedGuideManifest(
    listings.map((row) =>
      withCheckpointRelation(
        row.listing,
        candidateByCode.get(row.listing.planCode),
      ),
    ),
    doubles,
  );
  writeJson(join(root, "manifest.json"), { version, plans });
  writeJson(join(root, "shared-editions.json"), {
    version,
    academicYear: ACADEMIC_YEAR,
    shared,
  });
  writeJson(join(root, "inventory.json"), {
    academicYear: ACADEMIC_YEAR,
    entries,
    offers,
    details: Object.fromEntries(details),
    ...reconciled,
    requestIncidents: incidents,
  });
  process.stdout.write(
    `${JSON.stringify({ entries: entries.length, details: details.size, candidates: reconciled.candidates.length, plans: plans.length, shared: shared.length })}\n`,
  );
}

try {
  await run();
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : "Inventario URJC interrumpido"}\n`,
  );
  process.exitCode = 1;
}

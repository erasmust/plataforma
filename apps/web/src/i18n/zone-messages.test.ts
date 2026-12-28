import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import es from "../../messages/es.json";
import { ZONE_NAMESPACES, type Zone } from "./zone-messages";

const src = join(import.meta.dirname, "..");
const app = join(src, "app");

type Module = {
  client: boolean;
  imports: string[];
  namespaces: string[];
  /** What this reading cannot follow; the test fails instead of guessing. */
  unclear: string[];
};

function resolveImport(from: string, specifier: string): string | undefined {
  const path = join(dirname(from), specifier);
  return ["", ".tsx", ".ts", "/index.ts", "/index.tsx"]
    .map((end) => path + end)
    .find((file) => existsSync(file) && statSync(file).isFile());
}

function readModule(file: string, code = readFileSync(file, "utf8")): Module {
  const found: Module = {
    client: /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*["']use client["']/.test(
      code,
    ),
    imports: [],
    namespaces: [],
    unclear: [],
  };
  for (const [, typeOnly, fixed, lazy] of code.matchAll(
    /^\s*(?:import|export)\s+(type\s)?(?:[^;"]*?from\s+)?"(\.[^"]+)"|(?<!typeof )import\(\s*"(\.[^"]+)"/gm,
  )) {
    const specifier = fixed ?? lazy;
    if (typeOnly || !specifier || specifier.endsWith(".css")) continue;
    // It would put every text in the JavaScript that all pages download.
    if (specifier.endsWith("messages/es.json")) {
      found.unclear.push(`import ${specifier}`);
      continue;
    }
    const target = resolveImport(file, specifier);
    if (target) found.imports.push(target);
    else found.unclear.push(`import ${specifier}`);
  }
  for (const [call, name, other] of code.matchAll(
    /\buseTranslations\(\s*(?:"(\w+)[^"]*")?([^)]*)\)/g,
  )) {
    if (name) found.namespaces.push(name);
    else if (other?.trim()) found.unclear.push(call);
    // Without a namespace, the keys carry it: t("SignIn.title").
    else
      for (const [, prefix] of code.matchAll(/["'`]([A-Z]\w*)\./g))
        if (prefix && prefix in es) found.namespaces.push(prefix);
  }
  if (/\buseMessages\(/.test(code)) found.unclear.push("useMessages()");
  return found;
}

const modules = new Map<string, Module>();
function moduleOf(file: string): Module {
  let found = modules.get(file);
  if (!found) {
    found = readModule(file);
    modules.set(file, found);
  }
  return found;
}

/** Namespaces of the client components under a route file, with who asks. */
function clientNeeds(entry: string): {
  needs: Map<string, string>;
  unclear: string[];
} {
  const needs = new Map<string, string>();
  const unclear: string[] = [];
  const seen = new Set<string>();
  const visit = (file: string, insideClient: boolean) => {
    const found = moduleOf(file);
    // What a client module imports runs in the browser too.
    const client = insideClient || found.client;
    const key = `${client} ${file}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (client) {
      for (const name of found.namespaces) needs.set(name, relative(src, file));
      unclear.push(...found.unclear.map((x) => `${relative(src, file)}: ${x}`));
    }
    for (const next of found.imports) visit(next, client);
  };
  visit(entry, false);
  return { needs, unclear };
}

const ROUTE_FILE =
  /^(?:page|layout|template|error|global-error|loading|not-found|forbidden|unauthorized|default)\.tsx$/;
const routeFiles = readdirSync(app, { recursive: true, encoding: "utf8" })
  .filter((file) => ROUTE_FILE.test(basename(file)))
  .sort();

/** The provider above a route file: its area's layout or the root layout. */
function zoneOf(file: string): Zone {
  if (file === "page.tsx") return "portada";
  const area = file.split("/")[0] ?? "";
  return area in ZONE_NAMESPACES ? (area as Zone) : "acceso";
}

describe("texts sent to the browser (ADR-016)", () => {
  it.each(routeFiles)(
    "%s receives every text its client components use",
    (file) => {
      const zone = zoneOf(file);
      const { needs, unclear } = clientNeeds(join(app, file));
      expect(unclear).toEqual([]);
      const sent: readonly string[] = ZONE_NAMESPACES[zone];
      expect(
        [...needs]
          .filter(([name]) => !sent.includes(name))
          .map(([name, by]) => `add ${name} to "${zone}": ${by} uses it`),
      ).toEqual([]);
    },
  );

  it.each(Object.keys(ZONE_NAMESPACES) as Zone[])(
    "%s is provided by its layout and sends nothing that nobody uses",
    (zone) => {
      const provider =
        zone === "acceso"
          ? "layout.tsx"
          : zone === "portada"
            ? "page.tsx"
            : `${zone}/layout.tsx`;
      expect(readFileSync(join(app, provider), "utf8")).toContain(
        `<ZoneProvider zone="${zone}">`,
      );
      const used = new Set(
        routeFiles
          .filter((file) => zoneOf(file) === zone)
          .flatMap((file) => [...clientNeeds(join(app, file)).needs.keys()]),
      );
      expect([...ZONE_NAMESPACES[zone]].sort()).toEqual([...used].sort());
    },
  );

  it("reads the forms in which a component asks for its texts", () => {
    const file = join(src, "components", "sample.tsx");
    expect(
      readModule(
        file,
        '/** Doc. */\n"use client";\nimport { a } from "./form-error";\nimport type { B } from "./gone";\nconst t = useTranslations("SignIn");',
      ),
    ).toEqual({
      client: true,
      imports: [join(src, "components", "form-error.tsx")],
      namespaces: ["SignIn"],
      unclear: [],
    });
    expect(
      readModule(
        file,
        'const t = useTranslations();\nt("SignUp.title"); t(`Common.appName`); f("Other.thing");',
      ).namespaces,
    ).toEqual(["SignUp", "Common"]);
    expect(
      readModule(file, 'import "./gone";\nuseTranslations(zone);').unclear,
    ).toEqual(["import ./gone", "useTranslations(zone)"]);
    expect(
      readModule(file, 'import es from "../../messages/es.json";').unclear,
    ).toEqual(["import ../../messages/es.json"]);
  });
});

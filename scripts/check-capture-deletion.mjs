import { globSync, lstatSync, readFileSync } from "node:fs";
import { parseSync } from "@swc/core";

const FILES_PACKAGE = "@ea/files";
const DELETION_FACTORY = "getCaptureFileStore";

function usesRestrictedImport(node) {
  if (node.source?.value === FILES_PACKAGE) {
    // Namespace imports and wildcard re-exports would expose deletion too.
    return (
      !node.specifiers ||
      node.specifiers.some((specifier) => {
        const name = specifier.imported ?? specifier.orig ?? specifier.local;
        return (
          !["ImportSpecifier", "ExportSpecifier"].includes(specifier.type) ||
          (name?.value ?? name?.name) === DELETION_FACTORY
        );
      })
    );
  }
  // Keep runtime module loads (dynamic import and require) from exposing the
  // entire package. Ordinary consumers use named static imports.
  return (
    (node.type === "CallExpression" ||
      node.type === "TsExternalModuleReference") &&
    (node.expression?.value === FILES_PACKAGE ||
      node.arguments?.some(
        ({ expression }) => expression.value === FILES_PACKAGE,
      ))
  );
}

function containsRestrictedImport(node) {
  if (node === null || typeof node !== "object") return false;
  return (
    usesRestrictedImport(node) ||
    Object.values(node).some(containsRestrictedImport)
  );
}

for (const path of globSync(
  "{apps,packages,infra,scripts}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  {
    exclude: [
      "**/node_modules/**",
      "**/.next/**",
      "**/dist/**",
      "**/coverage/**",
    ],
  },
)) {
  const file = path.replaceAll("\\", "/");
  if (
    /^(packages\/core\/sources|packages\/base\/files)\//.test(file) ||
    /\.test\.[^.]+$/.test(file)
  )
    continue;
  // A route folder can be named like a file (`app/sw.js/route.ts`). What it
  // holds is checked on its own. What a link holds is not, so a link fails.
  if (lstatSync(path).isDirectory()) continue;

  const ast = parseSync(readFileSync(path, "utf8"), {
    syntax: /\.[cm]?tsx?$/.test(file) ? "typescript" : "ecmascript",
    tsx: file.endsWith(".tsx"),
    jsx: file.endsWith(".jsx"),
    decorators: true,
  });
  if (containsRestrictedImport(ast)) {
    process.stderr.write(
      `${file}: only sources can import @ea/files deletion; use named imports for other operations.\n`,
    );
    process.exitCode = 1;
  }
}

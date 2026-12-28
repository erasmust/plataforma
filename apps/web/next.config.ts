import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { AppError, Common } from "./messages/es.json";
import {
  HTTPS_FORWARDED_PROTO_PATTERN,
  STATIC_HSTS_HEADERS,
  STATIC_SECURITY_HEADERS,
} from "./src/lib/security-headers";

// Next.js only reads .env files in apps/web; the monorepo keeps one at the
// root (README, «Cómo arrancar»). Load it if it exists. Variables already set
// (CI, Azure, Playwright) are never overwritten.
try {
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const config: NextConfig = {
  output: "standalone",
  // Written into the bundle at build time. app/global-error.tsx has no
  // provider, and importing es.json there would send every text to everyone.
  env: {
    GLOBAL_ERROR_TEXTS: JSON.stringify({
      ...AppError,
      appName: Common.appName,
    }),
  },
  poweredByHeader: false,
  // Do not write apps/web/AGENTS.md on `next dev`: AGENTS.md at the root is
  // the only entry point for agents (PR-10).
  agentRules: false,
  // Enables forbidden() and app/forbidden.tsx (HTTP 403).
  experimental: { authInterrupts: true },
  // Baseline protective headers for all paths (including static bundles and
  // public assets skipped by src/proxy.ts). Per-request CSP nonces and API CSP
  // are applied in src/proxy.ts.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [...STATIC_SECURITY_HEADERS],
      },
      {
        source: "/:path*",
        has: [
          {
            type: "header",
            key: "x-forwarded-proto",
            value: HTTPS_FORWARDED_PROTO_PATTERN,
          },
        ],
        headers: [...STATIC_HSTS_HEADERS],
      },
    ];
  },
  // The monorepo root, so the standalone output traces workspace packages.
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  transpilePackages: [
    "@ea/institutions",
    "@ea/catalog",
    "@ea/sources",
    "@ea/engine",
    "@ea/memory",
    "@ea/mobility",
    "@ea/collaboration",
    "@ea/tracking",
    "@ea/services",
    "@ea/error-reporting",
    "@ea/identity",
    "@ea/audit",
    "@ea/notifications",
    "@ea/ai-port",
    "@ea/files",
    "@ea/jobs",
  ],
};

// Interface texts live in messages/es.json (ADR-016); see src/i18n/request.ts.
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(config);

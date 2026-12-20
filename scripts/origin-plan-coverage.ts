import { readFile } from "node:fs/promises";
import {
  originPlanProvenance,
  reportOriginPlanCoverage,
  summarizeOriginPlanProvenance,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { normalizeUamListingTotal, ORIGIN_PLAN_RELATIONS } from "@ea/sources";
import { z } from "zod";

const connector = z.enum(["uam-sigma-html", "urjc-guias-pdf"]);
const nonBlank = z.string().trim().min(1);
const url = z.url({ protocol: /^https?$/ });
const evidence = z.object({ url, quote: nonBlank });
const scope = z.object({
  connectorId: connector,
  centerCode: nonBlank.nullable(),
  planCode: nonBlank,
  academicYear: z
    .string()
    .regex(/^[1-9]\d{3}-\d{2}$/)
    .refine(
      (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
    ),
  listingUrl: url,
});
const manifestSchema = z.object({
  version: z.literal(1),
  plans: z.array(
    scope
      .extend({
        expectedCount: z.number().int().nonnegative().nullable(),
        evidence,
        // Manifests written before #347 omit the method: it stays unknown.
        relation: z.enum(ORIGIN_PLAN_RELATIONS).optional(),
        variantLabel: nonBlank.max(280).nullish(),
        guides: z.array(z.object({ code: nonBlank, guideUrl: url })),
        incidents: z.array(
          z.object({
            code: nonBlank.nullable(),
            reason: nonBlank,
            // Older reports ignored this field. Only a verifiable match
            // can identify the old SIGMA plan-level request failure.
            evidence: evidence.nullish().catch(undefined),
          }),
        ),
      })
      .refine(
        (plan) =>
          (plan.connectorId === "uam-sigma-html") ===
          (plan.centerCode !== null),
      ),
  ),
});
const bindingsSchema = z.object({
  institutions: z.partialRecord(connector, z.uuid()),
  plans: z.array(scope.extend({ studyPlanId: z.uuid() })),
});

function planKey(plan: z.infer<typeof scope>): string {
  return JSON.stringify([
    plan.connectorId,
    plan.centerCode,
    plan.planCode,
    plan.academicYear,
    plan.listingUrl,
  ]);
}

async function main(manifestPath: string, bindingsPath: string) {
  const [inventory, mapping] = await Promise.all([
    readFile(manifestPath, "utf8"),
    readFile(bindingsPath, "utf8"),
  ]);
  const manifest = manifestSchema.parse(JSON.parse(inventory));
  const bindings = bindingsSchema.parse(JSON.parse(mapping));
  const planIds = new Map(
    bindings.plans.map((plan) => [planKey(plan), plan.studyPlanId]),
  );
  const keys = new Set(manifest.plans.map(planKey));
  if (
    keys.size !== manifest.plans.length ||
    planIds.size !== bindings.plans.length
  ) {
    throw new Error("coverage_duplicate_plans");
  }
  if ([...planIds.keys()].some((key) => !keys.has(key))) {
    throw new Error("coverage_unknown_binding");
  }

  const plans = [];
  for (const plan of manifest.plans) {
    normalizeUamListingTotal(plan);
    const institutionId = bindings.institutions[plan.connectorId];
    if (!institutionId) throw new Error("coverage_institution_binding_missing");
    const report = await reportOriginPlanCoverage({
      ...plan,
      institutionId,
      studyPlanId: planIds.get(planKey(plan)) ?? null,
    });
    plans.push({
      centerCode: plan.centerCode,
      listingUrl: plan.listingUrl,
      provenance: originPlanProvenance(plan),
      ...report,
    });
  }
  const provenance = summarizeOriginPlanProvenance(plans);
  process.stdout.write(
    `${JSON.stringify({ version: 1, provenance, plans }, null, 2)}\n`,
  );
}

const [manifestPath, bindingsPath, ...extra] = process.argv.slice(2);
if (!manifestPath || !bindingsPath || extra.length > 0) {
  process.stderr.write(
    "Uso: node --experimental-transform-types scripts/origin-plan-coverage.ts <manifiesto.json> <vínculos.json>\n",
  );
  process.exitCode = 1;
} else {
  try {
    await main(manifestPath, bindingsPath);
  } catch (error) {
    const message =
      error instanceof Error && /^coverage_[a-z_]+$/.test(error.message)
        ? error.message
        : "consulta, manifiesto o vínculos inválidos";
    process.stderr.write(`No se pudo generar la cobertura (${message}).\n`);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

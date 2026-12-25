import {
  type ActiveMembership,
  type Actor,
  authorize,
  GLOBAL_RESOURCE,
  type UserResource,
} from "@ea/identity";
import {
  assertHttpUrl,
  type ConnectorExtractionProfile,
  computeFingerprints,
  extractDocument,
  sha256Hex,
} from "@ea/sources";
import { buildSyntheticPdf } from "../../packages/core/sources/src/extraction/test-pdf.ts";

const now = new Date("2026-12-25T00:00:00Z");
export const officialUrl = "https://universidad-ficticia.test/guias/fic-420";
export const firstTopic = "Construir modelos con datos ficticios.";
export const secondTopic = "Comparar modelos con datos ficticios.";
export const personalMarkers = {
  author: "Autor Sintetico FIC420",
  teacher: "Docente Sintetico FIC420",
  email: "contacto-420@ficticia.test",
} as const;

export function makeGuidePdf(topic = firstTopic) {
  return buildSyntheticPdf({
    author: personalMarkers.author,
    pages: [
      [
        "GUIA DOCENTE FICTICIA",
        "Codigo: FIC-420",
        `Docente: ${personalMarkers.teacher}`,
        `Contacto ${personalMarkers.email}`,
        "CONTENIDOS",
        topic,
      ],
    ],
  });
}

// Only these generated teaching guides may be extracted as PDF submissions.
const allowedGuidePdfs = new Map([
  [sha256Hex(makeGuidePdf()), "guide-420-original"],
  [sha256Hex(makeGuidePdf(secondTopic)), "guide-420-revised"],
]);

export function makeTranscriptPdf(heading = "EXPEDIENTE ACADEMICO FICTICIO") {
  return buildSyntheticPdf({
    pages: [[heading, "Registro: SINTETICO-420"]],
  });
}

const officialPage = new TextEncoder().encode(
  `<h1>GUIA DOCENTE FICTICIA</h1><p>Codigo: FIC-420</p>
   <p>Docente: ${personalMarkers.teacher}</p><p>${personalMarkers.email}</p>
   <h2>CONTENIDOS</h2><p>${firstTopic}</p>`,
);
const profile = {
  profileId: "guide-contribution-fixture",
  version: "1.0.0",
  sectionHeadingPatterns: [/^(?:GUIA DOCENTE FICTICIA|CONTENIDOS)$/],
  fields: {
    code: [{ labelPattern: /^Codigo$/ }],
    contents: [{ sectionHeadingPattern: /^CONTENIDOS$/ }],
  },
  pii: { inlineLabelPatterns: [/^Docente$/i] },
} satisfies Omit<ConnectorExtractionProfile, "format">;

const ownerResource: UserResource = {
  kind: "user",
  ownerUserId: "student-owner-420",
  institutionId: "institution-fictional-420",
};

function user(
  userId: string,
  membership: Partial<ActiveMembership>,
  mfaEnabled = false,
): Extract<Actor, { kind: "user" }> {
  return {
    kind: "user",
    userId,
    mfaEnabled,
    memberships: [
      {
        role: "student",
        scopeType: "global",
        scopeId: null,
        validFrom: now,
        validUntil: null,
        revokedAt: null,
        ...membership,
      },
    ],
  };
}

export const actors = {
  owner: user(ownerResource.ownerUserId, {}),
  ownerWithTeamRole: user(ownerResource.ownerUserId, { role: "team" }, true),
  revokedOwner: user(ownerResource.ownerUserId, { revokedAt: now }),
  revokedTeam: user("revoked-team-420", { role: "team", revokedAt: now }, true),
  peer: user("student-peer-420", {}),
  visitor: { kind: "visitor" },
  reviewer: user("reviewer-420", { role: "team" }, true),
  teamWithoutMfa: user("team-no-mfa-420", { role: "team" }),
  scopedTeam: user(
    "scoped-team-420",
    {
      role: "team",
      scopeType: "institution",
      scopeId: ownerResource.institutionId,
    },
    true,
  ),
  expiredTeam: user(
    "expired-team-420",
    { role: "team", validUntil: now },
    true,
  ),
} satisfies Record<string, Actor>;

type Submission = {
  documentKind: "guide" | "transcript";
  link?: string;
  pdf?: Uint8Array;
};

type Provenance =
  { kind: "official-link"; url: string } | { kind: "pdf"; fixtureId: string };
export type GuideAvailability = "missing" | "available" | "unknown";
type State = "Sin verificar" | "Revisada" | "Rechazada";
type Purpose = "private" | "academic" | "sharing";

async function prepareSubmission(input: Submission) {
  if (input.documentKind === "transcript") throw new Error("transcript");

  let provenance: Provenance;
  let bytes: Uint8Array;
  let format: "html" | "pdf";
  if (input.link !== undefined) {
    const url = assertHttpUrl(input.link).href;
    // The local page is the only stand-in for an official source. No URL is fetched.
    if (url !== officialUrl) throw new Error("unknown-fixture-link");
    provenance = { kind: "official-link", url };
    bytes = officialPage;
    format = "html";
  } else {
    if (!input.pdf) throw new Error("missing-guide");
    bytes = new Uint8Array(input.pdf);
    const fixtureId = allowedGuidePdfs.get(sha256Hex(bytes));
    if (fixtureId === undefined) throw new Error("unlisted-pdf-fixture");
    provenance = { kind: "pdf", fixtureId };
    format = "pdf";
  }

  const contentType = format === "html" ? "text/html" : "application/pdf";
  const clean = await extractDocument(
    { bytes, contentType },
    { ...profile, format },
  );
  const cleanText =
    format === "html"
      ? clean.document.sections
          .map(({ heading, text }) =>
            [heading, text].filter(Boolean).join("\n"),
          )
          .filter(Boolean)
          .join("\n\n")
      : clean.document.pages.map((page) => page.text).join("\n");
  const fingerprints = await computeFingerprints(
    {
      bytes,
      contentType,
      url: provenance.kind === "official-link" ? provenance.url : "",
    },
    {
      version:
        format === "html"
          ? "guide-contribution-fixture-html@2"
          : "guide-contribution-fixture@1",
      normalize: () => cleanText,
    },
  );
  return { provenance, bytes, clean, fingerprints };
}

type Prepared = Awaited<ReturnType<typeof prepareSubmission>>;
type Entry = Pick<Prepared, "provenance" | "clean" | "fingerprints"> & {
  version: number;
  status: State;
};

// Test-only model. Existing actions are proxies for identity and role predicates.
// Their use here grants no contribution permission anywhere in the application.
export function createRehearsal(catalogAvailability: GuideAvailability) {
  const originals = new Map<number, Uint8Array>();
  const versions = new Map<number, Entry>();
  let nextVersion = 1;

  function canManage(actor: Actor) {
    return authorize(actor, "student.context.manage", ownerResource, now)
      .allowed;
  }

  function pendingReview(actor: Actor, version: number) {
    const entry = versions.get(version);
    if (
      !authorize(actor, "team.catalog.review", GLOBAL_RESOURCE, now).allowed ||
      (actor.kind === "user" && actor.userId === ownerResource.ownerUserId) ||
      entry?.status !== "Sin verificar"
    ) {
      throw new Error("forbidden");
    }
    return entry;
  }

  const rehearsal = {
    async submit(actor: Actor, input: Submission) {
      if (!canManage(actor)) throw new Error("forbidden");
      if (catalogAvailability !== "missing") {
        throw new Error("guide-not-confirmed-missing");
      }
      const { provenance, bytes, clean, fingerprints } =
        await prepareSubmission(input);
      if (!canManage(actor)) throw new Error("forbidden");
      const version = nextVersion++;
      versions.set(version, {
        version,
        provenance,
        fingerprints,
        clean,
        status: "Sin verificar",
      });
      if (provenance.kind === "pdf") originals.set(version, bytes);
      return version;
    },
    reviewEvidence(actor: Actor, version: number) {
      const { clean, provenance } = pendingReview(actor, version);
      return structuredClone({ ...clean, version, provenance });
    },
    read(actor: Actor, version: number, purpose: Purpose) {
      const entry = versions.get(version);
      if (purpose !== "private" || !canManage(actor) || !entry) {
        throw new Error("forbidden");
      }
      const { provenance, fingerprints, status } = entry;
      return structuredClone({ version, provenance, fingerprints, status });
    },
    decide(actor: Actor, version: number, verdict: "Revisada" | "Rechazada") {
      const entry = pendingReview(actor, version);
      versions.set(version, { ...entry, status: verdict });
    },
    remove(actor: Actor, version: number) {
      if (!canManage(actor)) throw new Error("forbidden");
      originals.delete(version);
      return versions.delete(version);
    },
  };
  return { rehearsal, originals: originals as ReadonlyMap<number, Uint8Array> };
}

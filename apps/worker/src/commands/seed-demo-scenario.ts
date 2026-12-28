import { randomUUID } from "node:crypto";
import { createAiPort, FakeAiAdapter } from "@ea/ai-port";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import {
  type AnalysisDetailRecord,
  engineAnalyzeDestinationJob,
  requestDestinationAnalysis,
  runDestinationAnalysis,
} from "@ea/engine";
import { type Actor, loadUserActorByEmail } from "@ea/identity";
import {
  saveAgreement,
  saveCall,
  saveEntry,
  saveOffer,
  saveProgramme,
  saveRule,
} from "@ea/institutions";
import { enqueue } from "@ea/jobs";
import { markAffectedAnalysesForReview } from "@ea/memory";
import {
  addDestinationInterest,
  getStudentContext,
  saveProposalDraft,
  saveProposalVersion,
  saveStudentContext,
} from "@ea/mobility";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  recordSyntheticCapture,
  registerSource,
} from "@ea/sources";
import { addDays, checkSeedEnvironment } from "./seed-demo-guard.ts";

// Builds, for an existing local account, the scenario of the student home
// prototype (M6-03b): four destinations in study, an N:M analysis with a
// conditional block, an analysis whose guide changed, one still queued, one
// not analysed, a sourced deadline nine days ahead and a proposal with a
// version and unversioned changes.
//
// Everything is fictitious: institutions are named "(demostración)", every
// URL is under the reserved .test domain and the analyses are scripted with
// the fake AI adapter (no AI calls, no cost). It only runs against a local
// database and never in production (seed-demo-guard.ts).

type SignedIn = Extract<Actor, { kind: "user" }>;

const TEAM = "demo-seed";
const ACADEMIC_YEAR = "2026-27";
const PERIOD = "S2";

// Preserve every UUID digit without creating phone-like numbers in demo data.
function demoId() {
  return Array.from(randomUUID().replaceAll("-", ""), (digit) =>
    "ABCDEFGHIJKLMNOP".charAt(Number.parseInt(digit, 16)),
  ).join("");
}

const profile: ConnectorExtractionProfile = {
  profileId: "demo-seed-guide",
  version: "1",
  format: "html",
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    period: [{ labelPattern: /^Period$/ }],
    languages: [{ labelPattern: /^Language$/ }],
    contents: [{ selector: "#contents" }],
    learningOutcomes: [{ selector: "#outcomes" }],
  },
};

type GuideInput = {
  code: string;
  title: string;
  credits: string;
  language: string | null;
  contents: string;
};

type Published = {
  courseId: string;
  editionId: string;
  contentsFragmentId: string;
  contents: string;
};

function okId(
  label: string,
  result: { ok: true; id: string } | { ok: false; error: string },
): string {
  if (!result.ok) throw new Error(`${label}: ${result.error}`);
  return result.id;
}

function scenarioSources(run: string) {
  const host = `demo-${run.toLowerCase()}.example.test`;
  const source = (path: string) => ({
    sourceUrl: `https://${host}/${path}`,
    sourceQuote:
      "Dato ficticio de demostración: no describe ninguna institución real.",
  });

  async function institution(
    key: string,
    name: string,
    country: string,
  ): Promise<string> {
    return okId(
      `institution ${key}`,
      await saveEntry(
        "institution",
        null,
        {
          code: `DEMO-${key}-${run}`,
          name,
          country,
          website: `https://${host}/${key.toLowerCase()}`,
          ...source(key.toLowerCase()),
        },
        TEAM,
      ),
    );
  }

  return { source, institution, publish: publishGuide.bind(null, host) };
}

async function capture(host: string, institutionId: string, guide: GuideInput) {
  const registered = await registerSource({
    institutionId,
    url: `https://${host}/guides/${demoId()}`,
    kind: "html",
    connector: profile.profileId,
  });
  const bytes = new TextEncoder().encode(
    [
      `<h1>${guide.title}</h1>`,
      `<p>Code: ${guide.code}</p>`,
      `<p>Credits: ${guide.credits} ECTS</p>`,
      `<p>Period: ${PERIOD}</p>`,
      guide.language ? `<p>Language: ${guide.language}</p>` : "",
      `<p id="contents">${guide.contents}</p>`,
      '<p id="outcomes">Aplicar los contenidos en casos prácticos.</p>',
    ].join("\n"),
  );
  const { captureId } = await recordSyntheticCapture({
    sourceId: registered.id,
    bytes,
    contentType: "text/html",
  });
  const extracted = await extractCapture({ captureId, profile });
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: TEAM,
    notes: "Guía ficticia de demostración (seed:demo)",
  });
  return extracted;
}

async function publishGuide(
  host: string,
  institutionId: string,
  guide: GuideInput,
): Promise<Published> {
  const course = await resolveCourse(
    { institutionId, code: guide.code, title: guide.title },
    TEAM,
  );
  const extracted = await capture(host, institutionId, guide);
  const refs: FieldFragmentRefs = {};
  for (const fragment of extracted.fragments) {
    if (fragment.field === "section") continue;
    const field = fragment.field as keyof FieldFragmentRefs;
    const list = refs[field];
    if (list) list.push(fragment.id);
    else refs[field] = [fragment.id];
  }
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      extractionId: extracted.extraction.id,
      academicYear: ACADEMIC_YEAR,
      periodNormalized: PERIOD,
      fieldFragmentRefs: refs,
    },
    TEAM,
  );
  const published = await publishCourseEdition(draft.id, TEAM);
  const contents = extracted.fragments.find((f) => f.field === "contents");
  if (!contents) throw new Error(`no contents fragment for ${guide.code}`);
  return {
    courseId: course.id,
    editionId: published.edition.id,
    contentsFragmentId: contents.id,
    contents: guide.contents,
  };
}

type ScriptedBlock = {
  origin: Published[];
  destination: Published[];
  status: "recomendada" | "condicional";
  rationale: string;
  /** Open questions about this block, for coordination. */
  doubts?: string[];
};

async function analyse(
  actor: SignedIn,
  destinationInstitutionId: string,
  asOf: string,
  script: { blocks: ScriptedBlock[]; doubts: string[] } | null,
): Promise<AnalysisDetailRecord | null> {
  const requested = await requestDestinationAnalysis(
    actor,
    { destinationInstitutionId, academicYear: ACADEMIC_YEAR, asOf },
    // No job: the seed runs the analysis itself, so a running worker with
    // another AI configuration can never pick it up.
    { enqueueJob: false },
  );
  if (!requested.ok) throw new Error(`analysis request: ${requested.error}`);
  if (!script) {
    // The home shows it as "analizando". Its job is not due for a year, so the
    // worker neither runs it nor closes the analysis as abandoned.
    await enqueue(
      engineAnalyzeDestinationJob,
      { analysisId: requested.analysis.id },
      { startAfter: new Date(Date.now() + 365 * 86_400_000) },
    );
    return null;
  }
  const adapter = new FakeAiAdapter({
    structuredCostMicroEur: 0,
    onGenerateStructured: () => ({
      blocks: script.blocks.map((b) => ({
        originCourseEditionIds: b.origin.map((c) => c.editionId),
        destinationCourseEditionIds: b.destination.map((c) => c.editionId),
        proposedStatus: b.status,
        claims: b.destination.map((c) => ({
          fragmentId: c.contentsFragmentId,
          // A literal prefix of the destination guide, so the citation verifies.
          quotedText: c.contents.split(/[.,;]/)[0] ?? c.contents,
          rationale: b.rationale,
        })),
        doubts: (b.doubts ?? []).map((message, i) => ({
          code: `demo_block_doubt_${i + 1}`,
          message,
        })),
      })),
      doubts: script.doubts.map((message, i) => ({
        code: `demo_doubt_${i + 1}`,
        message,
      })),
    }),
  });
  const result = await runDestinationAnalysis(requested.analysis.id, {
    aiPort: createAiPort({
      adapter,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    }),
    asOf,
    academicYear: ACADEMIC_YEAR,
  });
  return result.analysis;
}

function item(c: Published, guide: GuideInput) {
  return {
    editionId: c.editionId,
    code: guide.code,
    title: guide.title,
    creditsValue: guide.credits,
    creditsSystem: "ECTS",
    period: PERIOD,
  };
}

export async function seedDemo(
  email: string,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<{
  run: string;
  userId: string;
  origin: string;
  destinations: string[];
}> {
  const guard = checkSeedEnvironment(env);
  if (!guard.ok) throw new Error(`seed refused: ${guard.reason}`);
  const run = demoId();
  const { source, institution, publish } = scenarioSources(run);

  const actor = await loadUserActorByEmail(email);
  const existing = await getStudentContext(actor);
  if (!existing.ok) throw new Error(`context: ${existing.error}`);
  if (existing.context)
    throw new Error(
      "seed refused: the account already has an academic context; use a new local account",
    );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
  }).format(now);

  // --- institutions, degree, plan and rules (all fictitious)
  const origin = await institution(
    "ORIG",
    "Universidad de Madrid (demostración)",
    "ES",
  );
  const bo = await institution("BO", "Bolonia (demostración)", "IT");
  const br = await institution("BR", "Brno (demostración)", "CZ");
  const lo = await institution("LO", "Łódź (demostración)", "PL");
  const dr = await institution("DR", "Dresde (demostración)", "DE");
  const degree = okId(
    "degree",
    await saveEntry(
      "degree",
      null,
      {
        institutionId: origin,
        name: "Grado en Ingeniería Informática (demostración)",
        level: "Grado",
        ...source("grado"),
      },
      TEAM,
    ),
  );
  const plan = okId(
    "plan",
    await saveEntry(
      "studyPlan",
      null,
      {
        degreeId: degree,
        code: `DEMO-PLAN-${run}`,
        validFrom: "2026-01-01",
        ...source("plan"),
      },
      TEAM,
    ),
  );
  const rules = [
    { type: "block_credits", params: { system: "ECTS", tolerance: "0" } },
    { type: "period", params: { compatible: { S2: ["S2"] } } },
    {
      type: "language",
      params: { evidence: "declared_or_accredited", match: "any" },
    },
  ];
  for (const rule of rules) {
    okId(
      `rule ${rule.type}`,
      await saveRule(
        null,
        {
          institutionId: origin,
          centreId: null,
          degreeId: degree,
          studyPlanId: null,
          type: rule.type,
          status: "published",
          params: rule.params,
          validFrom: "2026-01-01",
          validUntil: null,
          ...source(`normas/${rule.type}`),
        },
        TEAM,
      ),
    );
  }

  // --- guides: origin
  const g = {
    est: {
      code: "18492",
      title: "Estadística II",
      credits: "6",
      language: "Español",
      contents:
        "Probabilidad, inferencia estadística, contrastes de hipótesis y regresión lineal.",
    },
    red: {
      code: "18467",
      title: "Redes I",
      credits: "6",
      language: "Español",
      contents:
        "Arquitectura TCP/IP, enrutamiento, capa de transporte y prácticas de laboratorio con analizador de tráfico.",
    },
    so: {
      code: "18471",
      title: "Sistemas Operativos",
      credits: "6",
      language: "Español",
      contents:
        "Procesos e hilos, planificación, memoria virtual y sistemas de ficheros.",
    },
    is: {
      code: "18480",
      title: "Ingeniería del Software",
      credits: "6",
      language: "Español",
      contents: "Requisitos, diseño, pruebas y proyecto en equipo.",
    },
    ia: {
      code: "18488",
      title: "Inteligencia Artificial",
      credits: "6",
      language: "Español",
      contents:
        "Búsqueda, razonamiento probabilístico e introducción al aprendizaje automático.",
    },
  } satisfies Record<string, GuideInput>;
  const o = {
    est: await publish(origin, g.est),
    red: await publish(origin, g.red),
    so: await publish(origin, g.so),
    is: await publish(origin, g.is),
    ia: await publish(origin, g.ia),
  };
  for (const item of Object.values(o)) {
    await associatePlanCourse(
      { studyPlanId: plan, courseId: item.courseId },
      TEAM,
    );
  }

  // --- guides: destinations
  const boGuides = {
    sl: {
      code: "BO-91250",
      title: "Statistical Learning",
      credits: "12",
      language: "Inglés",
      contents:
        "Statistical inference, linear regression, supervised learning and Bayesian networks.",
    },
    reti: {
      code: "BO-91262",
      title: "Reti di Calcolatori",
      credits: "6",
      language: null,
      contents:
        "Architettura TCP/IP, instradamento e livello di trasporto. Esame scritto finale.",
    },
    sist: {
      code: "BO-91271",
      title: "Sistemi Operativi",
      credits: "6",
      language: "Italiano",
      contents:
        "Processi e thread, scheduling, memoria virtuale e file system.",
    },
  } satisfies Record<string, GuideInput>;
  const brGuides = {
    ps: {
      code: "BR-IPT",
      title: "Probability and Statistics",
      credits: "5",
      language: "Inglés",
      contents:
        "Probability, random variables, statistical inference and hypothesis testing.",
    },
    net: {
      code: "BR-IPK",
      title: "Computer Communications and Networks",
      credits: "6",
      language: "Inglés",
      contents:
        "TCP/IP architecture, routing, transport layer and laboratory exercises.",
    },
    os: {
      code: "BR-IOS",
      title: "Operating Systems",
      credits: "6",
      language: "Inglés",
      contents: "Processes, scheduling, virtual memory and file systems.",
    },
    se: {
      code: "BR-IUS",
      title: "Software Engineering",
      credits: "4",
      language: "Inglés",
      contents: "Requirements, design and testing of software systems.",
    },
    tsp: {
      code: "BR-ITP",
      title: "Team Software Project",
      credits: "2",
      language: "Inglés",
      contents: "Semester-long project in teams of four.",
    },
    ai: {
      code: "BR-IZU",
      title: "Artificial Intelligence",
      credits: "6",
      language: "Inglés",
      contents: "Search, probabilistic reasoning and machine learning basics.",
    },
  } satisfies Record<string, GuideInput>;
  const loGuides: GuideInput[] = [
    {
      code: "LO-MS",
      title: "Mathematical Statistics",
      credits: "6",
      language: "Inglés",
      contents: "Estimation, hypothesis testing and regression models.",
    },
    {
      code: "LO-CN",
      title: "Computer Networks",
      credits: "6",
      language: "Inglés",
      contents: "Network layers, IP routing and transport protocols.",
    },
    {
      code: "LO-OS",
      title: "Operating Systems",
      credits: "6",
      language: "Inglés",
      contents: "Process management, memory management and file systems.",
    },
    {
      code: "LO-AI",
      title: "Artificial Intelligence",
      credits: "6",
      language: "Inglés",
      contents: "Search, knowledge representation and machine learning.",
    },
  ];
  const drGuides: GuideInput[] = [
    {
      code: "DR-RN",
      title: "Rechnernetze",
      credits: "6",
      language: "Alemán",
      contents: "Schichtenmodelle, Routing und Transportprotokolle.",
    },
    {
      code: "DR-BS",
      title: "Betriebssysteme",
      credits: "6",
      language: "Alemán",
      contents: "Prozesse, Speicherverwaltung und Dateisysteme.",
    },
  ];
  const d = {
    sl: await publish(bo, boGuides.sl),
    reti: await publish(bo, boGuides.reti),
    sist: await publish(bo, boGuides.sist),
    ps: await publish(br, brGuides.ps),
    net: await publish(br, brGuides.net),
    os: await publish(br, brGuides.os),
    se: await publish(br, brGuides.se),
    tsp: await publish(br, brGuides.tsp),
    ai: await publish(br, brGuides.ai),
  };
  for (const guide of loGuides) await publish(lo, guide);
  for (const guide of drGuides) await publish(dr, guide);

  // --- programme, call with a sourced deadline nine days ahead, offers
  const programme = okId(
    "programme",
    await saveProgramme(
      null,
      {
        code: `DEMO-PROG-${run}`,
        name: "Programa de movilidad (demostración)",
        ...source("programa"),
      },
      TEAM,
    ),
  );
  const call = okId(
    "call",
    await saveCall(
      null,
      {
        programmeId: programme,
        institutionId: origin,
        academicYear: ACADEMIC_YEAR,
        title: "Convocatoria 2026/27 (demostración)",
        deadlines: [
          {
            key: "learning-agreement",
            label: "Learning Agreement",
            startsAt: null,
            endsAt: addDays(today, 9),
            ...source("convocatoria#learning-agreement"),
          },
        ],
        ...source("convocatoria"),
      },
      TEAM,
    ),
  );
  for (const destination of [bo, br, lo, dr]) {
    const agreement = okId(
      "agreement",
      await saveAgreement(
        null,
        {
          programmeId: programme,
          originInstitutionId: origin,
          destinationInstitutionId: destination,
          validFrom: "2026-09-01",
          ...source("acuerdos"),
        },
        TEAM,
      ),
    );
    okId(
      "offer",
      await saveOffer(
        null,
        {
          callId: call,
          agreementId: agreement,
          degreeId: degree,
          places: 2,
          months: "5",
          languages: ["Inglés"],
          ...source("plazas"),
        },
        TEAM,
      ),
    );
  }

  // --- the student: context and four destinations in study
  const context = await saveStudentContext(actor, {
    institutionId: origin,
    degreeId: degree,
    studyPlanId: plan,
    academicYear: ACADEMIC_YEAR,
    period: PERIOD,
    languages: ["Inglés", "Italiano"],
    originCourseIds: Object.values(o).map((c) => c.courseId),
  });
  if (!context.ok) throw new Error(`context: ${context.error}`);
  for (const [priority, destination] of [bo, br, lo, dr].entries()) {
    const added = await addDestinationInterest(actor, {
      destinationInstitutionId: destination,
      priority: priority + 1,
    });
    if (!added.ok) throw new Error(`interest: ${added.error}`);
  }

  // --- analyses
  // Brno first: Bologna, analysed last, is the default focus of the home.
  await analyse(actor, br, today, {
    blocks: [
      {
        origin: [o.est],
        destination: [d.ps],
        status: "recomendada",
        rationale: "Probabilidad, inferencia y contrastes.",
      },
      {
        origin: [o.red],
        destination: [d.net],
        status: "recomendada",
        rationale: "Arquitectura TCP/IP con prácticas de laboratorio.",
      },
      {
        origin: [o.so],
        destination: [d.os],
        status: "recomendada",
        rationale: "Procesos, planificación y memoria virtual.",
      },
      {
        origin: [o.is],
        destination: [d.se, d.tsp],
        status: "recomendada",
        rationale: "Requisitos, diseño y pruebas, con proyecto en equipo.",
      },
      {
        origin: [o.ia],
        destination: [d.ai],
        status: "recomendada",
        rationale: "Búsqueda y razonamiento probabilístico.",
      },
    ],
    doubts: [],
  });
  const boAnalysis = await analyse(actor, bo, today, {
    blocks: [
      {
        origin: [o.est, o.ia],
        destination: [d.sl],
        status: "recomendada",
        rationale: "Cubre inferencia, regresión y aprendizaje automático.",
      },
      {
        origin: [o.red],
        destination: [d.reti],
        status: "recomendada",
        rationale: "Misma arquitectura TCP/IP y enrutamiento.",
        doubts: [
          "La guía de destino de Reti di Calcolatori no menciona prácticas de laboratorio y la de origen las exige. Pregunta si se pueden completar.",
        ],
      },
      {
        origin: [o.so],
        destination: [d.sist],
        status: "recomendada",
        rationale: "Mismos contenidos de procesos, memoria y ficheros.",
      },
    ],
    doubts: [],
  });
  await analyse(actor, lo, today, null);

  // The Brno Operating Systems guide changes after the analysis: a new
  // edition supersedes the old one and the analysis needs review.
  const osV2 = await publish(br, {
    ...brGuides.os,
    contents:
      "Processes, scheduling, virtual memory, file systems and containers.",
  });
  await markAffectedAnalysesForReview({
    triggerKind: "course_edition_superseded",
    previousVersionId: d.os.editionId,
    newVersionId: osV2.editionId,
    reason: "Guía de demostración actualizada (seed:demo)",
    actorUserId: TEAM,
  });

  // --- proposal for Bologna: one version, then an unversioned change
  if (!boAnalysis) throw new Error("bologna analysis missing");
  const [bo1, , bo3] = boAnalysis.blocks;
  if (!bo1 || !bo3) throw new Error("bologna blocks missing");
  const block = (
    b: typeof bo1,
    originItems: ReturnType<typeof item>[],
    destinationItems: ReturnType<typeof item>[],
  ) => ({
    id: b.id,
    status: b.status,
    originItems,
    destinationItems,
    analysisId: boAnalysis.id,
  });
  const first = block(
    bo1,
    [item(o.est, g.est), item(o.ia, g.ia)],
    [item(d.sl, boGuides.sl)],
  );
  const created = await saveProposalDraft(actor, {
    destinationInstitutionId: bo,
    academicYear: ACADEMIC_YEAR,
    period: PERIOD,
    title: "Propuesta para Bolonia",
    blocks: [first],
  });
  if (!created.ok) throw new Error(`draft: ${created.error}`);
  const version = await saveProposalVersion(actor, created.draft.id, {
    idempotencyKey: `demo-${run}-v1`,
    expectedRevision: created.draft.revision,
  });
  if (!version.ok) throw new Error(`version: ${version.error}`);
  const updated = await saveProposalDraft(
    actor,
    {
      academicYear: ACADEMIC_YEAR,
      period: PERIOD,
      title: "Propuesta para Bolonia",
      expectedRevision: created.draft.revision,
      blocks: [
        ...created.draft.blocks,
        block(bo3, [item(o.so, g.so)], [item(d.sist, boGuides.sist)]),
      ],
      doubts: created.draft.doubts,
    },
    { draftId: created.draft.id, now: new Date(now.getTime() + 60_000) },
  );
  if (!updated.ok) throw new Error(`draft update: ${updated.error}`);

  return {
    run,
    userId: actor.userId,
    origin,
    destinations: [bo, br, lo, dr],
  };
}

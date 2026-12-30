import {
  type CreditTotal,
  type ProposalBlock,
  type ProposalSnapshot,
  proposalState,
  proposalTotal,
} from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { renderReadableProposalPdf } from "../../../../../../packages/core/mobility/src/proposal-pdf-readable.ts";
import { readText } from "../../../../../../packages/core/mobility/src/proposal-pdf-reader-fixture.ts";
import messages from "../../../../messages/es.json";
import { formatCredits } from "../_home/hero";
import { proposalBrief } from "./_brief/brief";
import { copiedBrief } from "./_brief/copy-brief";
import { item, match, realChecks, version } from "./_brief/fixture";
import { agreementTables } from "./_frame/agreement";
import { proposalFrame } from "./_frame/frame";
import { proposalPaper } from "./_frame/paper";
import { stateText } from "./_frame/state";

/**
 * One saved version gives the same totals, open doubts and state on the page,
 * in its PDF, in the brief and in the tables of the agreement, whatever it has
 * inside. The PDF is written by another package, so nothing else holds it.
 */

const translator = <
  N extends "StudentProposalFrame" | "StudentBrief" | "StudentProposalState",
>(
  namespace: N,
) => createTranslator({ locale: "es", messages, namespace });
const tf = translator("StudentProposalFrame");
const tb = translator("StudentBrief");
const ts = translator("StudentProposalState");

/** Always the same cases, so that a failure can be repeated. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CREDITS = [
  "6",
  "6.0",
  "3",
  "4.5",
  "4.35",
  "1.1",
  "0.3333",
  "12",
  "10.05",
];

function generated(seed: number) {
  const next = random(seed);
  const pick = <T>(from: readonly T[]): T =>
    from[Math.floor(next() * from.length)] as T;
  const seen = { twice: false, decimals: false, unknown: false, mixed: false };
  const course = (code: string) => {
    const credits = pick(CREDITS);
    const odd = next();
    const system = odd < 0.06 ? "unknown" : odd < 0.12 ? "CFU" : "ECTS";
    if (credits.includes(".")) seen.decimals = true;
    if (system === "unknown") seen.unknown = true;
    if (system === "CFU") seen.mixed = true;
    return item(code, `Curso ${code}`, credits, { creditsSystem: system });
  };
  const blocks: ProposalBlock[] = [];
  const size = Math.floor(next() * 5);
  for (let i = 0; i < size; i++) {
    const origin = Array.from({ length: 1 + Math.floor(next() * 2) }, (_, j) =>
      course(`O${i}${j}`),
    );
    const destination = Array.from(
      { length: 1 + Math.floor(next() * 2) },
      (_, j) => course(`D${i}${j}`),
    );
    const [before] = blocks;
    const [shared] = before?.destinationItems ?? [];
    if (shared && next() < 0.4) {
      seen.twice = true;
      // Sometimes with other credits: then it cannot be known which.
      destination[0] =
        next() < 0.25 ? { ...shared, creditsValue: "7.25" } : shared;
    }
    const [home] = before?.originItems ?? [];
    if (home && next() < 0.15) origin[0] = home;
    blocks.push(
      match(`b${i}`, origin, destination, {
        status: pick([
          "recomendada",
          "recomendada",
          "condicional",
          "sin_evaluar",
        ]),
        citations: [],
      }),
    );
  }
  const doubts = Array.from({ length: Math.floor(next() * 3) }, (_, i) => ({
    id: `duda-${i}`,
    text: `¿Duda ficticia ${i}?`,
    resolved: next() < 0.4,
    blockId: null,
    sourceUrl: null,
  }));
  return { snapshot: version(blocks, { doubts }), seen };
}

const total = (value: CreditTotal | null) =>
  value
    ? `${formatCredits(value.value)} ${value.system}`
    : tf("creditsUnknown");

function onPage(snapshot: ProposalSnapshot) {
  const { balance } = proposalFrame({
    draft: {
      id: "draft",
      title: snapshot.title,
      academicYear: snapshot.academicYear,
      destinationInstitutionId: "destino",
      updatedAt: new Date(snapshot.savedAt),
      blocks: snapshot.blocks,
    },
    today: snapshot.blocks,
    drafts: [],
    versions: [],
    institutions: [],
  });
  const state = proposalState(snapshot);
  const { name, why } = stateText(ts, state);
  return { balance, state, says: `${name}. ${why}` };
}

async function check(snapshot: ProposalSnapshot) {
  const { balance, state, says } = onPage(snapshot);
  const pdf = readText(await renderReadableProposalPdf(snapshot, 1));
  expect(pdf).toContain(`Estado al guardarla: ${says}`);

  const brief = proposalBrief({
    snapshot,
    versionNumber: 1,
    checks: realChecks(snapshot, []),
    outdated: [],
    changes: new Map(),
  });
  expect(brief.state).toEqual(state);
  expect(
    copiedBrief(brief, tb, {
      mark: "NO OFICIAL",
      notice: "Aviso.",
      today: snapshot.savedAt,
      state: says,
    }).text,
  ).toContain(`Estado: ${says}`);

  const paper = proposalPaper({
    blocks: snapshot.blocks,
    academicYear: snapshot.academicYear,
    editions: [],
    outdated: [],
  });
  const tables = agreementTables(paper);
  expect(tables.open).toHaveLength(state.unevaluated + state.conditional);
  expect(pdf.match(/\[Abierta\]/g) ?? []).toHaveLength(
    state.unevaluated + state.conditional + state.written,
  );

  if (balance.kind === "vacio") {
    expect([snapshot.blocks.length, state.kind]).toEqual([0, "vacia"]);
    expect(pdf).not.toContain("Créditos:");
    return;
  }
  expect(pdf).toContain(
    `Créditos: ${tf("creditsTotal", {
      destination: total(balance.destination),
      origin: total(balance.origin),
    })}.`,
  );
  expect(brief.totals).toEqual({
    origin: balance.origin,
    destination: balance.destination,
  });
  // The rows of each table add up to the total that is written below them.
  for (const [rows, sum] of [
    [tables.a, balance.destination],
    [tables.b, balance.origin],
  ] as const)
    if (sum)
      expect(
        proposalTotal(
          rows.map((c, i) =>
            item(String(i), c.title, c.credits, { creditsSystem: c.system }),
          ),
        ),
      ).toEqual(sum);
}

describe("one version says the same everywhere", () => {
  it("with any mix of courses, credits and doubts", async () => {
    const met = { twice: 0, decimals: 0, unknown: 0, mixed: 0 };
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 80; seed++) {
      const { snapshot, seen } = generated(seed);
      for (const key of Object.keys(met) as (keyof typeof met)[])
        if (seen[key]) met[key] += 1;
      kinds.add(onPage(snapshot).state.kind);
      try {
        await check(snapshot);
      } catch (error) {
        throw new Error(`Case ${seed}`, { cause: error });
      }
    }
    // The cases are only worth it if they have what usually breaks.
    for (const times of Object.values(met)) expect(times).toBeGreaterThan(4);
    expect([...kinds].sort()).toEqual(["con_dudas", "evaluada", "vacia"]);
  }, 60_000);

  it("with a destination course in two equivalences, decimals and unknown credits", async () => {
    const host = item("D", "Compartida", "7.5");
    const twice = version([
      match("1", [item("A", "A", "4.35")], [host], { status: "sin_evaluar" }),
      match("2", [item("B", "B", "1.1")], [host]),
    ]);
    expect(onPage(twice).balance).toEqual({
      kind: "totales",
      origin: { value: "5.45", system: "ECTS" },
      destination: { value: "7.5", system: "ECTS" },
    });
    await check(twice);

    const unknown = version([
      match(
        "1",
        [item("A", "A", "6")],
        [{ ...host, creditsSystem: "unknown" }],
      ),
    ]);
    expect(onPage(unknown).state).toMatchObject({
      kind: "con_dudas",
      unsummed: true,
    });
    await check(unknown);
  });
});

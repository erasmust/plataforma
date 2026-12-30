import { madridDate } from "../../../lib/madrid-date";
import { formatShortDate } from "./dates";
import { isAttended } from "./pending";
import type { StudentHome } from "./types";

/**
 * What is already done for the destination in focus, one line under the
 * headline. Only what is stored, with its date: it says neither how good it is
 * nor what is missing.
 */
export type DoneFact =
  | {
      kind: "analisis";
      state: "listo" | "parcial" | "revisar" | "anterior";
      at: string;
    }
  | { kind: "analisis"; state: "en_curso" | "fallido"; at: null }
  | { kind: "unidas"; joined: number; total: number }
  | { kind: "version"; version: number; at: string; changed: boolean }
  /** Courses joined and no version yet. */
  | { kind: "sin_version" };

export function doneFacts(home: StudentHome): DoneFact[] {
  if (home.state !== "en_marcha") return [];
  const facts: DoneFact[] = [];
  const a = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  )?.analysis;
  if (a?.status === "queued" || a?.status === "running")
    facts.push({ kind: "analisis", state: "en_curso", at: null });
  else if (a?.status === "failed")
    facts.push({ kind: "analisis", state: "fallido", at: null });
  else if (a?.completedAt)
    facts.push({
      kind: "analisis",
      state:
        a.status === "needs_review"
          ? "revisar"
          : a.outdated
            ? "anterior"
            : a.isPartial
              ? "parcial"
              : "listo",
      at: a.completedAt,
    });

  const p = home.proposal;
  if (!p) return facts;
  const courses = home.origin?.courses ?? [];
  if (p.blockCount > 0)
    facts.push({
      kind: "unidas",
      joined: courses.filter((c) => isAttended(p, c.courseId)).length,
      total: courses.length,
    });
  const last = p.versions.at(-1);
  if (last)
    facts.push({
      kind: "version",
      version: last.versionNumber,
      at: last.createdAt,
      changed: p.hasUnversionedChanges,
    });
  else if (p.blockCount > 0) facts.push({ kind: "sin_version" });
  return facts;
}

const day = (at: string) => formatShortDate(madridDate(new Date(at)));

/** The message of `StudentHomeFacts` that says it. */
export function factMessage(fact: DoneFact): {
  key: DoneFact["kind"];
  values: Record<string, string | number>;
} {
  switch (fact.kind) {
    case "analisis":
      return {
        key: fact.kind,
        values: { state: fact.state, date: fact.at ? day(fact.at) : "" },
      };
    case "unidas":
      return {
        key: fact.kind,
        values: { joined: fact.joined, total: fact.total },
      };
    case "version":
      return {
        key: fact.kind,
        values: {
          version: fact.version,
          date: day(fact.at),
          changed: String(fact.changed),
        },
      };
    case "sin_version":
      return { key: fact.kind, values: {} };
  }
}

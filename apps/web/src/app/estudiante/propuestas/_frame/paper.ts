import type { ProposalBlock } from "@ea/mobility";
import { safeSourceHref } from "../proposal-ui";

/**
 * The proposal as a document (M6-25): its table and where its courses come
 * from, always read from the stored draft. Pure.
 */

type Item = ProposalBlock["originItems"][number];

type Edition = {
  editionId: string;
  academicYear: string;
  sourceUrl: string | null;
  capturedAt: Date | null;
};

export type PaperCourse = {
  key: string;
  /** The same in every match it is in. */
  course: string;
  code: string;
  title: string;
  /** Teaching period of its guide. */
  period: Item["period"];
  credits: string;
  system: string;
  href: string | null;
};

export type PaperRow = {
  id: string;
  status: ProposalBlock["status"];
  byHand: boolean;
  /** Its evaluation is older than the selection or than one of its guides. */
  outdated: boolean;
  origin: PaperCourse[];
  destination: PaperCourse[];
};

export type PaperSource = {
  side: "origen" | "destino";
  year: string;
  /** First and last day its guides were read; null when it is not known. */
  read: { from: string; to: string } | null;
  guides: { title: string; href: string }[];
};

export type Paper = {
  rows: PaperRow[];
  sources: PaperSource[];
  /** Courses without a public guide to cite. */
  unsourced: string[];
  /** Years of the guides that are not the one of the proposal. */
  otherYears: string[];
};

/** Stored drafts can predate the check of this date: only a real one counts. */
export function knownDate(value: string | null): string | null {
  const day = value?.match(/^\d{4}-\d{2}-\d{2}(?=T|$)/)?.[0];
  if (!value || !day || Number.isNaN(Date.parse(value))) return null;
  // Date.parse moves 30 February to March instead of refusing it.
  return new Date(day).toISOString().startsWith(day) ? value : null;
}

export function proposalPaper(input: {
  blocks: readonly ProposalBlock[];
  academicYear: string | null;
  editions: readonly Edition[];
  /** Ids of the blocks whose evaluation no longer holds. */
  outdated: readonly string[];
}): Paper {
  const byId = new Map(input.editions.map((e) => [e.editionId, e]));
  const facts = (item: Item) => {
    const edition = item.editionId ? byId.get(item.editionId) : undefined;
    return {
      href: safeSourceHref(item.sourceUrl ?? edition?.sourceUrl ?? null),
      year: item.academicYear ?? edition?.academicYear ?? null,
      read:
        knownDate(item.sourceDate) ??
        edition?.capturedAt?.toISOString() ??
        null,
    };
  };
  const course = (item: Item, i: number): PaperCourse => ({
    key: `${item.editionId ?? item.code}:${i}`,
    course: item.courseId ?? item.editionId ?? `${item.code}:${item.title}`,
    code: item.code,
    title: item.title,
    period: item.period,
    credits: item.creditsValue,
    system: item.creditsSystem,
    href: facts(item).href,
  });

  const sources = new Map<string, PaperSource>();
  const unsourced = new Set<string>();
  const years = new Set<string>();
  for (const side of ["destino", "origen"] as const)
    for (const item of input.blocks.flatMap((b) =>
      side === "origen" ? b.originItems : b.destinationItems,
    )) {
      const { href, year, read } = facts(item);
      if (year) years.add(year);
      if (!href || !year) {
        unsourced.add(item.title);
        continue;
      }
      // A guide without a date never borrows the one of another.
      const key = `${side}:${year}:${read ? "read" : "undated"}`;
      const source = sources.get(key) ?? {
        side,
        year,
        read: null,
        guides: [],
      };
      if (!source.guides.some((g) => g.href === href && g.title === item.title))
        source.guides.push({ title: item.title, href });
      if (read) {
        // By instant: each date may be in another time zone.
        const days = [read, ...Object.values(source.read ?? {})].sort(
          (a, b) => Date.parse(a) - Date.parse(b),
        );
        source.read = { from: days[0] ?? read, to: days.at(-1) ?? read };
      }
      sources.set(key, source);
    }

  return {
    rows: input.blocks.map((b) => ({
      id: b.id,
      status: b.status,
      byHand: b.analysisId === null,
      outdated: input.outdated.includes(b.id),
      origin: b.originItems.map(course),
      destination: b.destinationItems.map(course),
    })),
    sources: [...sources.values()],
    unsourced: [...unsourced],
    otherYears: input.academicYear
      ? [...years].filter((y) => y !== input.academicYear).sort()
      : [],
  };
}

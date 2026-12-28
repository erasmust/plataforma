import type { EditionSnapshotRecord } from "@ea/catalog";
import type { AnalysisDetailRecord } from "@ea/engine";
import type { MobilityPeriod, ProposalBlock } from "@ea/mobility";
import type { FragmentSnapshotRecord } from "@ea/sources";
import { httpUrl } from "../../_home/alerts";

export const SOURCES_PATH = "/estudiante/fuentes";
export const RULES_PATH = `${SOURCES_PATH}/normas`;
export const OWN_GUIDES_PATH = `${SOURCES_PATH}/tuyas`;

/**
 * «Guías» (M6-25): the public guides behind the student's analyses, one sheet
 * each. It only shows the facts the edition stores and the short passages an
 * analysis quotes, never the whole guide, and links to the original.
 */

type Edition = Pick<
  EditionSnapshotRecord,
  | "editionId"
  | "code"
  | "title"
  | "academicYear"
  | "creditsValue"
  | "creditsSystem"
  | "periodNormalized"
  | "languages"
  | "extractionId"
  | "sourceUrl"
  | "capturedAt"
>;

export type GuidesInput = {
  /** Latest analysis with a result of each destination, in order. */
  analyses: readonly Pick<
    AnalysisDetailRecord,
    "id" | "destinationInstitutionId" | "blocks" | "isPartial"
  >[];
  names: ReadonlyMap<string, string>;
  editions: readonly Edition[];
  fragments: readonly Pick<FragmentSnapshotRecord, "id" | "extractionId">[];
  drafts: readonly {
    id: string;
    destinationInstitutionId: string;
    blocks: readonly Pick<ProposalBlock, "destinationItems">[];
  }[];
  context: { period: MobilityPeriod; languages: readonly string[] };
  /** Raw `?guia=` value. */
  selected: string | null;
};

export type GuideItem = {
  key: string;
  title: string;
  /** The student's courses it was compared with. */
  origin: string[];
  inProposal: boolean;
  selected: boolean;
  href: string;
};

export type GuideSheet = {
  institution: string;
  title: string;
  code: string;
  year: string;
  credits: { value: string; system: string; origin: string };
  /** The credits of a block of several courses are not of this one alone. */
  shared: boolean;
  period: Edition["periodNormalized"];
  /** null when the guide or the student leaves it open. */
  periodFits: boolean | null;
  languages: string[];
  languageFits: boolean | null;
  quotes: { key: string; text: string; means: string }[];
  href: string | null;
  capturedAt: string | null;
  origin: string[];
  proposalHref: string | null;
  engineHref: string;
};

export type GuidesView = {
  groups: { id: string; name: string; guides: GuideItem[] }[];
  sheet: GuideSheet | null;
  /** The address names a guide: on a phone, the sheet comes alone. */
  asked: boolean;
};

const language = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toLocaleLowerCase("es")
    .split(/[\s(,]/)[0];

export function periodFits(
  guide: Edition["periodNormalized"],
  stay: MobilityPeriod,
): boolean | null {
  if (guide !== "S1" && guide !== "S2" && guide !== "anual") return null;
  if (stay !== "S1" && stay !== "S2" && stay !== "anual") return null;
  return stay === "anual" || guide === stay;
}

export function guidesView(input: GuidesInput): GuidesView {
  const editions = new Map(input.editions.map((e) => [e.editionId, e]));
  const extraction = new Map(input.fragments.map((f) => [f.id, f]));
  const titles = (ids: readonly string[]) =>
    ids.flatMap((id) => editions.get(id)?.title ?? []);
  const entries = input.analyses.flatMap((analysis) => {
    const draft = input.drafts.find(
      (d) => d.destinationInstitutionId === analysis.destinationInstitutionId,
    );
    return [...analysis.blocks]
      .sort((a, b) => a.blockIndex - b.blockIndex)
      .flatMap((block) =>
        block.destinationCourseEditionIds.flatMap((id) => {
          const edition = editions.get(id);
          return edition
            ? [
                {
                  // A guide may answer several blocks, each with its own quotes.
                  key: `${block.id}.${id}`,
                  analysis,
                  block,
                  edition,
                  origin: titles(block.originCourseEditionIds),
                  draft,
                  inProposal: (draft?.blocks ?? []).some((b) =>
                    b.destinationItems.some((i) => i.editionId === id),
                  ),
                },
              ]
            : [];
        }),
      );
  });
  const asked = entries.find((e) => e.key === input.selected);
  const open = asked ?? entries.find((e) => e.inProposal) ?? entries[0];
  const groups = input.analyses.flatMap((a) => {
    const guides = entries
      .filter((e) => e.analysis.id === a.id)
      .map(
        (e): GuideItem => ({
          key: e.key,
          title: e.edition.title,
          origin: e.origin,
          inProposal: e.inProposal,
          selected: e.key === open?.key,
          href: `${SOURCES_PATH}?${new URLSearchParams({ guia: e.key })}`,
        }),
      );
    return guides.length
      ? [
          {
            id: a.destinationInstitutionId,
            name: input.names.get(a.destinationInstitutionId) ?? "",
            guides,
          },
        ]
      : [];
  });
  if (!open) return { groups, sheet: null, asked: false };
  const { edition, block, analysis } = open;
  const spoken = new Set(input.context.languages.map(language));
  return {
    groups,
    asked: asked !== undefined,
    sheet: {
      institution: input.names.get(analysis.destinationInstitutionId) ?? "",
      title: edition.title,
      code: edition.code,
      year: edition.academicYear,
      credits: {
        value: edition.creditsValue,
        system: edition.creditsSystem,
        origin: block.originCreditsTotal,
      },
      shared: block.destinationCourseEditionIds.length > 1,
      period: edition.periodNormalized,
      periodFits: periodFits(edition.periodNormalized, input.context.period),
      languages: edition.languages,
      languageFits:
        edition.languages.length === 0 || spoken.size === 0
          ? null
          : edition.languages.some((l) => spoken.has(language(l))),
      quotes: analysis.isPartial
        ? []
        : block.claims
            .filter(
              (c) =>
                extraction.get(c.fragmentId)?.extractionId ===
                edition.extractionId,
            )
            .map((c) => ({
              key: c.id,
              text: c.quotedText,
              means: c.rationale,
            })),
      href: edition.sourceUrl ? httpUrl(edition.sourceUrl) : null,
      capturedAt: edition.capturedAt?.toISOString() ?? null,
      origin: open.origin,
      proposalHref:
        open.inProposal && open.draft
          ? `/estudiante/propuestas/${open.draft.id}`
          : null,
      engineHref: `/estudiante/analisis/${analysis.id}?${new URLSearchParams({ bloque: block.id })}`,
    },
  };
}

/**
 * The student's courses by what happens to their guide. One outside the plan
 * may have a published guide: it is not waiting for it. Without a known plan
 * no guide is searched for, so nothing can be said about the missing ones.
 */
export function ownGuidesView<
  T extends { credits: object | null; outsidePlan: boolean },
>(courses: readonly T[], { planKnown }: { planKnown: boolean }) {
  const have = courses.filter((c) => c.credits !== null);
  const rest = courses.filter((c) => c.credits === null);
  const unknown = planKnown ? [] : rest;
  const missing = planKnown ? rest.filter((c) => !c.outsidePlan) : [];
  const outside = planKnown ? rest.filter((c) => c.outsidePlan) : [];
  const heading: "unknown" | "missing" | "outside" | "all" = unknown.length
    ? "unknown"
    : missing.length
      ? "missing"
      : outside.length
        ? "outside"
        : "all";
  return { have, missing, outside, unknown, heading };
}

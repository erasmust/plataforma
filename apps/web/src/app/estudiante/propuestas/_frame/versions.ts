import type { ProposalBlock } from "@ea/mobility";
import { type PdfVersion, proposalPdfFilename } from "../pdf-filename";

/**
 * «Versiones» of «Mis propuestas» (M6-11, block 4; canvas Propuestas): the
 * immutable versions of the current draft, newest first, and what the saved
 * draft changes against the last one («Cambios frente a la vN»). Blocks are
 * compared by their origin courses, which is what a student recognises.
 */

type Block = Pick<ProposalBlock, "originItems" | "destinationItems">;

type Version = {
  id: string;
  versionNumber: number;
  createdAt: Date;
  snapshot: {
    blocks: readonly Block[];
    doubts: readonly { resolved: boolean }[];
  };
};

export type VersionItem = {
  id: string;
  number: number;
  filename: string;
  createdAt: string;
  blocks: number;
  openDoubts: number;
};

export type VersionChanges = {
  base: number;
  added: string[];
  removed: string[];
};

const keyOf = (b: Block) =>
  b.originItems
    .map((i) => i.courseId ?? i.editionId ?? `${i.code}:${i.title}`)
    .sort()
    .join("|") +
  "→" +
  b.destinationItems
    .map((i) => i.courseId ?? i.editionId ?? `${i.code}:${i.title}`)
    .sort()
    .join("|");

const nameOf = (b: Block) =>
  `${b.originItems.map((i) => i.title).join(" + ")} ↔ ${b.destinationItems
    .map((i) => i.title)
    .join(" + ")}`;

export function versionList(
  versions: readonly (Version & PdfVersion)[],
): VersionItem[] {
  return [...versions]
    .sort((a, b) => b.versionNumber - a.versionNumber)
    .map((v) => ({
      id: v.id,
      number: v.versionNumber,
      filename: proposalPdfFilename(v),
      createdAt: v.createdAt.toISOString(),
      blocks: v.snapshot.blocks.length,
      openDoubts: v.snapshot.doubts.filter((d) => !d.resolved).length,
    }));
}

/** Null without versions: there is nothing to compare with. */
export function versionChanges(
  draftBlocks: readonly Block[],
  versions: readonly Version[],
): VersionChanges | null {
  const last = [...versions].sort(
    (a, b) => b.versionNumber - a.versionNumber,
  )[0];
  if (!last) return null;
  const before = new Map(last.snapshot.blocks.map((b) => [keyOf(b), b]));
  const now = new Map(draftBlocks.map((b) => [keyOf(b), b]));
  return {
    base: last.versionNumber,
    added: [...now].filter(([k]) => !before.has(k)).map(([, b]) => nameOf(b)),
    removed: [...before].filter(([k]) => !now.has(k)).map(([, b]) => nameOf(b)),
  };
}

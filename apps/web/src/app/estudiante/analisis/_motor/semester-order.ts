import { compareExactCredits } from "@ea/engine";

export type SemesterScore = {
  recommended: string;
  doubts: number;
  extra: string | null;
};

function compareBase(left: SemesterScore, right: SemesterScore): number {
  const byCredits = compareExactCredits(right.recommended, left.recommended);
  if (byCredits !== 0) return byCredits;
  return left.doubts - right.doubts;
}

function compareKnownExtra(
  left: SemesterScore & { extra: string },
  right: SemesterScore & { extra: string },
): number {
  return compareExactCredits(left.extra, right.extra);
}

function hasKnownExtra<T extends SemesterScore>(
  entry: T,
): entry is T & { extra: string } {
  return entry.extra !== null;
}

function groupSorted<T>(
  entries: readonly T[],
  compare: (left: T, right: T) => number,
): T[][] {
  const sorted = [...entries].sort(compare);
  const groups: T[][] = [];
  for (const entry of sorted) {
    const current = groups.at(-1);
    const reference = current?.[0];
    if (current && reference !== undefined && compare(reference, entry) === 0) {
      current.push(entry);
    } else {
      groups.push([entry]);
    }
  }
  return groups;
}

/**
 * Classifies already-validated semester scores into ordered tie groups:
 * higher exact recommended origin credits, fewer doubts, and lower extra
 * destination load only when every entry in that tied subgroup has a known
 * `extra` in a common unit verified by the caller. Never picks a winner on a
 * tie. No quality metric is applied while none is reliable.
 */
export function groupSemesterScores<T extends SemesterScore>(
  entries: readonly T[],
): T[][] {
  if (entries.length === 0) return [];
  const groups: T[][] = [];
  for (const subgroup of groupSorted(entries, compareBase)) {
    if (subgroup.length > 1 && subgroup.every(hasKnownExtra)) {
      groups.push(...groupSorted(subgroup, compareKnownExtra));
    } else {
      groups.push(subgroup);
    }
  }
  return groups;
}

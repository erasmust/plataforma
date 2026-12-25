import type { CaptureReviewDecision } from "@ea/sources";

type Purpose = "comparison" | "continuity";
type Item = { createdAt: number } & (
  | { kind: "draft" }
  | {
      kind: "original";
      review?: { decision: CaptureReviewDecision; at: number };
    }
);
export type Policy = Partial<
  Record<Item["kind"], Partial<Record<Purpose, number>>>
>;
type Use = { purpose: Purpose; justifiedUntil: number };

const day = 86_400_000;

// Mirror purge-originals.ts without loading its database or storage adapters.
function ceiling(item: Item): number {
  if (item.kind === "draft") return Number.MAX_SAFE_INTEGER;
  const { createdAt, review } = item;
  const absolute = createdAt + 90 * day;
  if (!review || review.decision === "in_review") return absolute;
  return Math.min(absolute, review.at + 30 * day);
}

// Durations run from creation, even when the set of justified uses changes.
export function simulate(item: Item, policy: Policy, uses: readonly Use[]) {
  const bytes = new Map([["fixture", "synthetic payload"]]);
  const start = item.createdAt;
  const cap = ceiling(item);
  function deadlines(current: readonly Use[]) {
    const result = new Map<Purpose, number>();
    for (const { purpose, justifiedUntil } of current) {
      const duration = policy[item.kind]?.[purpose];
      if (
        duration === undefined ||
        !Number.isSafeInteger(duration) ||
        duration <= 0 ||
        !Number.isSafeInteger(start + duration) ||
        !Number.isSafeInteger(justifiedUntil)
      )
        continue;
      const until = Math.min(start + duration, justifiedUntil, cap);
      result.set(purpose, Math.max(result.get(purpose) ?? start, until));
    }
    return result;
  }

  let active = deadlines(uses);
  let clock = start;
  function sweep(now: number, replacement?: readonly Use[]) {
    if (!Number.isSafeInteger(now) || now < clock)
      throw new RangeError("Invalid clock");
    clock = now;
    if (!bytes.size) return false;
    if (replacement && [...active.values()].some((end) => now < end)) {
      active = deadlines(replacement);
    }
    for (const [purpose, end] of active) {
      if (!(now < end)) active.delete(purpose);
    }
    return active.size === 0 && bytes.delete("fixture");
  }

  return {
    sweep,
    read(purpose: Purpose, now: number) {
      sweep(now);
      return active.has(purpose) ? bytes.get("fixture") : undefined;
    },
    stored: () => bytes.has("fixture"),
  };
}

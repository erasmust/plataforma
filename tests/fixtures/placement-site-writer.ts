import { isDeepStrictEqual } from "node:util";
import { provideOfferEvidenceBatch } from "../../packages/core/mobility/src/offer-evidence-batch.ts";
import {
  type OfferScope,
  offerScopeKey,
} from "../../packages/core/mobility/src/offer-scope.ts";
import {
  type LocationSnapshot,
  projectLocations,
} from "./placement-location-evidence.ts";

type Batch = Parameters<typeof provideOfferEvidenceBatch>;
type Reading = [Batch[0], Batch[2]];

// One complete, ordered editorial stream per context, before any UI filter.
// Sequence and instant come from the simulated source, never from a reader.
export type SiteCut = {
  sequence: number;
  data: Batch[0];
  current: Batch[2];
  locations: LocationSnapshot;
};

function keyOf(scope: OfferScope) {
  const key = offerScopeKey(scope);
  if (!key) throw new Error("Invalid site scope");
  return key;
}

function compare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function byEdition(a: { editionId: string }, b: { editionId: string }) {
  return compare(a.editionId.toLowerCase(), b.editionId.toLowerCase());
}

function project({ data: source, current, locations }: SiteCut) {
  // Canonicalize only the private comparison, never the reader's input.
  const data = {
    ...source,
    editions: source.editions.toSorted(byEdition),
    rules: source.rules.toSorted((a, b) => compare(a.id, b.id)),
    // Several D39 scopes can share both the edition and the offer.
    // As in the inventory, a link without a valid scope has no target.
    links: source.links
      .flatMap((link) => {
        const key = offerScopeKey(link.reference.scope);
        return key ? [{ key, link }] : [];
      })
      .sort((a, b) => byEdition(a.link, b.link) || compare(a.key, b.key))
      .map(({ link }) => link),
  };
  // resolveEdition treats every spelling of a repeated key as ambiguous,
  // even across institutions. The default inventory can hide that key.
  const collisions = new Set<string>();
  let previous: string | undefined;
  for (const { editionId } of data.editions) {
    const key = editionId.toLowerCase();
    if (key === previous) collisions.add(key);
    previous = key;
  }
  const unique = data.editions.filter(
    (e) => !collisions.has(e.editionId.toLowerCase()),
  );

  const scopes = new Map<string, OfferScope>();
  for (const { scope } of data.conditions) {
    const key = offerScopeKey(scope);
    if (key) scopes.set(key, scope);
  }
  const requests = Array.from(scopes.values(), (scope) => ({ scope }));
  const places = projectLocations([...scopes.values()], locations);
  // Re-evaluate the whole inventory, including negative results, provenance
  // and sibling diagnostics. The request ordinal is local to this batch.
  const batch = provideOfferEvidenceBatch(data, requests, current, Symbol());
  // Keys are unique within a checked offer. Sort its detached citations
  // after verification so conflicting rows still reach the verifier.
  for (const { result } of batch) {
    if (result.status === "ready")
      result.citations.deadlines.sort((a, b) => compare(a.key, b.key));
  }
  // An explicit selection can ask for an edition outside the destination.
  // Its diagnosis can change even if the default inventory stays identical.
  const outside = provideOfferEvidenceBatch(
    data,
    requests.map(({ scope }) => ({
      scope,
      selection: unique
        .filter((e) => e.institutionId !== scope.destinationInstitutionId)
        .map((e) => e.editionId),
    })),
    current,
    Symbol(),
  ).map(({ result }) => (result.status === "ready" ? result.entries : []));
  const rows = new Map(
    batch.map(({ request, index, result }) => [
      keyOf(request.scope),
      { result, place: places[index], outside: outside[index] },
    ]),
  );
  return { rows, collisions };
}

type Sample = object;
type Stamp = { day: string; generations: Map<string, symbol> };

export function createSiteWriter(initial: SiteCut) {
  const samples = new WeakMap<Sample, Stamp>();
  let publishing = false;

  function prepare(input: SiteCut, previous?: SiteCut) {
    const cut = structuredClone(input);
    const { sequence, current, locations, data } = cut;
    // This fixture uses UTC. Real calendars must be established upstream.
    if (
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      !Number.isSafeInteger(locations.asOf) ||
      new Date(locations.asOf).toISOString().slice(0, 10) !== current.asOf ||
      (data.history && data.history.asOf !== current.asOf) ||
      (previous &&
        (sequence !== previous.sequence + 1 ||
          locations.asOf < previous.locations.asOf))
    ) {
      throw new Error("Inconsistent site cut");
    }
    return { cut, ...project(cut) };
  }

  let state = prepare(initial);
  let stamp: Stamp = {
    day: state.cut.current.asOf,
    generations: new Map(
      Array.from(state.rows.keys(), (key) => [key, Symbol()]),
    ),
  };

  function replace(input: SiteCut) {
    if (publishing) throw new Error("Cannot replace during delivery");
    const previous = state;
    const next = prepare(input, previous.cut);
    if (previous !== state) throw new Error("Concurrent replacement");
    // Every ready site accepts an explicit selection from any institution.
    // Unresolved offers return before inspecting the requested editions.
    const collisionsChanged = !isDeepStrictEqual(
      previous.collisions,
      next.collisions,
    );
    const generations = new Map<string, symbol>();
    for (const [key, row] of next.rows) {
      const prior = stamp.generations.get(key);
      generations.set(
        key,
        prior &&
          !(collisionsChanged && row.result.status === "ready") &&
          isDeepStrictEqual(previous.rows.get(key), row)
          ? prior
          : Symbol(),
      );
    }
    state = next;
    stamp = { day: next.cut.current.asOf, generations };
  }

  function capture() {
    const sample = Object.freeze({});
    samples.set(sample, stamp);
    return sample;
  }

  const origin = {
    read(sample: Sample): Reading | undefined {
      if (samples.get(sample) !== stamp) return undefined;
      return structuredClone([state.cut.data, state.cut.current]);
    },
    inspectWithdrawals(scope: OfferScope, candidates: ReadonlySet<Sample>) {
      const key = offerScopeKey(scope);
      if (!key) return { generation: null, observed: false };
      const generation = stamp.generations.get(key) ?? null;
      const observed =
        generation !== null &&
        Array.from(candidates).some(
          (sample) => samples.get(sample)?.generations.get(key) === generation,
        );
      return { generation, observed };
    },
    withCurrent(
      sample: Sample,
      scope: OfferScope,
      publish: (isCurrent: (scope: OfferScope) => boolean) => undefined,
    ) {
      const captured = samples.get(sample);
      if (!captured) return false;
      const isCurrent = (candidate: OfferScope) => {
        const key = offerScopeKey(candidate);
        if (!key) return false;
        const generation = captured.generations.get(key);
        return (
          captured.day === stamp.day &&
          generation !== undefined &&
          generation === stamp.generations.get(key)
        );
      };
      if (!isCurrent(scope)) return false;
      const outer = publishing;
      publishing = true;
      try {
        publish(isCurrent);
        return true;
      } finally {
        publishing = outer;
      }
    },
  };
  return { capture, replace, origin };
}

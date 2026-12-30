import { beforeEach, describe, expect, it, vi } from "vitest";
import { calendarEvents, tripDeadlines } from "./calendar-events";
import { type KnownArrival, loadArrival } from "./load-arrival";

const reads = vi.hoisted(() => ({
  profile: vi.fn(),
  interests: vi.fn(),
  drafts: vi.fn(),
  screen: vi.fn(),
  institutions: vi.fn(),
  remembered: vi.fn(),
}));
vi.mock("@ea/mobility", () => ({
  getStudentContext: reads.profile,
  listDestinationInterests: reads.interests,
  listProposalDrafts: reads.drafts,
}));
vi.mock("@ea/engine", () => ({ screenDestinationsForStudent: reads.screen }));
vi.mock("@ea/institutions", () => ({
  listInstitutionsByIds: reads.institutions,
}));
vi.mock("../../../shell/remembered-destination", () => ({
  rememberedDestination: reads.remembered,
}));

const actor = {
  kind: "user" as const,
  userId: "student",
  memberships: [],
  mfaEnabled: false,
};
const now = new Date("2026-12-29T12:00:00Z");
const none: Parameters<typeof loadArrival>[1] = {
  destination: null,
  semester: null,
};
const interest = (id: string, priority: number) => ({
  destinationInstitutionId: id,
  offerId: null,
  priority,
  createdAt: now,
  notes: "private",
});
const institution = (id: string, erasmusCode: string | null) => ({
  id,
  name: `Universidad ${id}`,
  country: "NO",
  website: "https://example.test",
  erasmusCode,
});
const block = (status: string) => ({ status });

async function arrival(asked = none, at = now) {
  const loaded = await loadArrival(actor, asked, at);
  if (loaded.state !== "arrival") throw new Error(loaded.state);
  return loaded;
}

const known = async (...args: Parameters<typeof arrival>) => {
  const loaded = await arrival(...args);
  if (!loaded.destination) throw new Error("no data");
  return loaded as KnownArrival;
};
/** The key of each text, as the calendar only puts them together. */
const copy = ((key: string) => key) as unknown as Parameters<
  typeof calendarEvents
>[0];

describe("M6-35 · arrival reads", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: "2026-27", period: "S2" },
    });
    reads.interests.mockResolvedValue({
      ok: true,
      interests: [interest("bergen", 1), interest("other", 2)],
    });
    reads.drafts.mockResolvedValue({ ok: true, drafts: [] });
    reads.screen.mockResolvedValue({ ok: true, screening: null });
    reads.institutions.mockResolvedValue([
      institution("bergen", "N BERGEN01"),
      institution("other", null),
    ]);
    reads.remembered.mockResolvedValue(null);
  });

  it.each(["profile", "interests", "drafts"] as const)(
    "propagates a refused %s instead of showing an empty page",
    async (step) => {
      reads[step].mockResolvedValue({ ok: false, error: "forbidden" });
      await expect(loadArrival(actor, none, now)).rejects.toThrow(
        /^Cannot read/,
      );
    },
  );

  it("only opens the student's own destinations", async () => {
    const asked = { destination: "someone-elses", semester: null };
    expect((await arrival(asked)).institution.id).toBe("bergen");
    expect(reads.institutions).not.toHaveBeenCalledWith(
      expect.arrayContaining(["someone-elses"]),
    );
    reads.remembered.mockResolvedValue("other");
    expect((await arrival()).institution.id).toBe("other");
    expect((await arrival()).destination).toBeNull();
  });

  it("asks for the profile when the course is missing", async () => {
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: null, period: "desconocido" },
    });
    expect(await loadArrival(actor, none, now)).toEqual({
      state: "profile",
      today: "2026-12-29",
    });
  });

  it("starts a whole course in its first semester", async () => {
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: "2026-27", period: "anual" },
    });
    expect(await arrival()).toMatchObject({ period: "S1", wholeYear: true });
    expect(await arrival({ destination: null, semester: "S2" })).toMatchObject({
      period: "S2",
      wholeYear: false,
    });
  });

  const planned = (period: string) =>
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: "2026-27", period },
    });

  it("goes on into the second semester of a whole course", async () => {
    planned("anual");
    const a = await known();
    expect(a.next).toMatchObject({ kind: "enrolment", day: "2027-02-01" });
    expect(a.later?.period).toBe("S2");
    const days = calendarEvents(copy, a).map((e) => [e.id, e.from]);
    expect(days).toContainEqual([
      "bergen-uib-2026-27-S2-enrolment",
      "2027-02-01",
    ]);
    expect(days).toContainEqual([
      "bergen-uib-2026-27-S2-officialEnd",
      "2027-06-20",
    ]);
    // The welcome of January is for who arrives then.
    expect(days.map(([id]) => id)).not.toContain(
      "bergen-uib-2026-27-S2-welcome",
    );
    expect(a.booking).toMatchObject({
      after: { text: expect.stringContaining("al menos cinco meses") },
    });
    planned("S1");
    expect(await known()).toMatchObject({ later: null, next: null });
  });

  it("gives every event a name of its own that no date changes", async () => {
    for (const period of ["S1", "S2", "anual", "desconocido"]) {
      planned(period);
      const a = await known();
      const ids = [...calendarEvents(copy, a), ...tripDeadlines(copy, a)].map(
        (e) => e.id,
      );
      expect(new Set(ids).size, period).toBe(ids.length);
      // Only the course is in the name, never a day.
      expect(ids.filter((id) => /\d{4}-\d{2}-\d{2}/.test(id))).toEqual([]);
    }
  });

  it("dates the registration once, with the words that give the three months", async () => {
    for (const [period, cases] of [
      ["S2", 1],
      ["anual", 1],
      ["desconocido", 2],
    ] as const) {
      planned(period);
      const [event, ...rest] = tripDeadlines(copy, await known());
      expect(rest, period).toEqual([]);
      expect(event?.due).toEqual({ months: 3 });
      expect(event?.description).toContain("within three months of your");
      expect(event?.description.match(/UDI/g)?.length, period).toBeGreaterThan(
        cases - 1,
      );
      expect(
        [/Un semestre: /, /Dos semestres o más: /].map((stay) =>
          stay.test(event?.description ?? ""),
        ),
        period,
      ).toEqual(cases === 2 ? [true, true] : [false, false]);
    }
  });

  it("keeps the welcome and the faculty meeting of who arrives in January", async () => {
    planned("S2");
    const days = calendarEvents(copy, await known()).map((e) => e.id);
    expect(days).toContain("bergen-uib-2026-27-S2-welcome");
    expect(days).toContain("bergen-uib-2026-27-S2-facultyMeeting");
  });

  it("does not contradict itself when its sources expire", async () => {
    // The welcome has expired, but it had already happened.
    expect(await known(none, new Date("2027-02-02T12:00:00Z"))).toMatchObject({
      window: { state: "past" },
      desk: null,
    });
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: "2027-28", period: "S1" },
    });
    const june = await known(none, new Date("2027-06-16T12:00:00Z"));
    expect(june).toMatchObject({
      next: "expired",
      booking: { kind: "conditional", until: "2027-06-24", expired: true },
      housing: { apply: { state: "closed", expired: true } },
    });
    expect(calendarEvents(copy, june)).toEqual([]);
  });

  it("tells in the calendar too that nobody hands the keys over on a Sunday", async () => {
    reads.institutions.mockResolvedValue([
      institution("bergen", "PL KRAKOW02"),
    ]);
    const krakow = await known();
    expect(krakow.keys).toMatchObject({ day: "2027-02-26" });
    const latest = calendarEvents(copy, krakow).find((e) =>
      e.id.endsWith("-latest"),
    );
    expect(latest?.description).toContain("eventLatestWhy keysEarlier");
  });

  it("lists what is still open before paying, and never takes admission for granted", async () => {
    expect((await arrival()).decisions).toEqual([
      { kind: "admission" },
      { kind: "noProposal" },
    ]);
    const draft = (id: string, day: string, statuses: string[]) => ({
      destinationInstitutionId: id,
      updatedAt: new Date(day),
      blocks: statuses.map(block),
    });
    reads.drafts.mockResolvedValue({
      ok: true,
      drafts: [
        draft("bergen", "2026-12-01", ["recomendada"]),
        draft("bergen", "2026-12-20", ["recomendada", "sin_evaluar"]),
        draft("other", "2026-12-28", ["condicional"]),
      ],
    });
    expect((await arrival()).decisions).toEqual([
      { kind: "admission" },
      { kind: "openBlocks", open: 1, total: 2 },
    ]);
  });
});

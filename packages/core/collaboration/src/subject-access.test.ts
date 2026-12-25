import type { RehearsalActor } from "@ea/identity";
import { describe, expect, it } from "vitest";
import { Conversations } from "./conversations.ts";
import { directory, mobility, order, person } from "./fixtures.ts";
import { version } from "./version-card-fixtures.ts";

type SendOptions = Partial<Parameters<Conversations["send"]>[1]>;
const thread = (revision = 1) => ({ code: "A", revision });
const c1 = (o: Partial<RehearsalActor> = {}) => person("c1", "coordinator", o);
const query = "Matrices";
const DENIED = "visitor other dispatch staff admin outside c2".split(" ");
const otherRoles: RehearsalActor["role"][] = [
  "student",
  "dispatcher",
  "team",
  "admin",
];
const NO_2FA = c1({ secondFactorVerified: false });
const BAD_C1: Array<RehearsalActor | null> = [
  null,
  NO_2FA,
  ...[{ revoked: true }, { validUntil: 10 }, { membershipId: "c1-2" }].map(c1),
  ...[{ centreId: "south" }, { institutionId: "elsewhere" }].map(c1),
  ...otherRoles.map((r) => person("c1", r, { secondFactorVerified: true })),
];
async function seed(segmentEnd = 70, grant = 50, first?: RehearsalActor) {
  const { actors, clock, resolve, now } = directory();
  const chat = new Conversations([mobility("A")], resolve, now, [version()]);
  const assign = (to: string, r: number, a: number, b: number) =>
    expect(chat.change("dispatch", order("A", to, r, a, b))).toBe("changed");
  const share = (until = 50) => {
    const p = chat.preview("owner", "A", "a2", ["q1"], until);
    const grantId = p && chat.grant("owner", "A", p.previewId);
    if (!grantId) throw new Error("Expected grant");
    return { grantId, subjectCode: "M1" };
  };
  assign("c1", 0, 10, segmentEnd);
  if (first) actors.set("c1", first);
  const ref = share(grant);
  const base = { code: "A", revision: 1, text: `${query}?`, subject: ref };
  const send = (id: string, key: string, x: SendOptions = {}) =>
    chat.send(id, { ...base, key, ...x });
  const q = await send("owner", "q");
  if (!q) throw new Error("Expected question");
  const deny = async (id: string, rev = 1) => {
    expect(chat.history(id, thread(rev))).toBeNull();
    expect(chat.readMessage(id, thread(rev), q)).toBeNull();
    expect(chat.search(id, thread(rev), query)).toBeNull();
    expect(await send(id, `d${rev}`, { revision: rev })).toBeNull();
  };
  const noCard = async (id: string, rev = 1) => {
    expect(chat.readMessage(id, thread(rev), q)).toBeNull();
    expect(chat.search(id, thread(rev), query)).toEqual({
      total: 0,
      items: [],
    });
    expect(await send(id, `a${rev}`, { revision: rev })).toBeNull();
    expect(await send("owner", `o${rev}`, { revision: rev })).toBeNull();
  };
  return { chat, actors, clock, ref, q, assign, share, send, deny, noCard };
}
describe("subject conversation access", () => {
  it("allows owner and coordinator to send, read and search subject messages", async () => {
    const { chat, ref, q, send } = await seed();
    const g = await send("owner", "g", { subject: undefined, text: "Gen" });
    const r = await send("c1", "r", { subject: undefined, replyTo: q });
    const c = await send("c1", "c");
    if (!g || !r || !c) throw new Error("Expected messages");
    for (const a of ["owner", "c1"]) {
      const gen = chat.readMessage(a, thread(), g);
      expect(gen && !("subject" in gen)).toBe(true);
      for (const id of [q, r, c])
        expect(chat.readMessage(a, thread(), id)?.subject).toEqual(ref);
      expect(chat.readMessage(a, thread(), "missing")).toBeNull();
      const hit = chat.search(a, thread(), query);
      expect([hit?.total, hit?.items.map((m) => m.id)]).toEqual([3, [q, r, c]]);
      expect(chat.history(a, thread())?.map((m) => m.id)).toEqual([q, g, r, c]);
    }
  });
  it.each(DENIED)("denies read, search and subject send to %s", async (id) => {
    const { chat, q, send, deny } = await seed();
    await deny(id);
    expect(await send(id, "r", { subject: undefined, replyTo: q })).toBeNull();
    expect(chat.search("owner", thread(), query)?.total).toBe(1);
  });
  it("enforces 2FA from start and restores coordinator access after 2FA", async () => {
    const s = await seed(70, 50, NO_2FA);
    await s.deny("c1");
    expect(s.chat.readMessage("owner", thread(), s.q)?.subject).toEqual(s.ref);
    s.actors.set("c1", c1());
    expect(s.chat.readMessage("c1", thread(), s.q)?.subject).toEqual(s.ref);
    expect(await s.send("c1", "ok")).toBeTypeOf("string");
  });
  it.each(BAD_C1)("revalidates coordinator eligibility (%#)", async (next) => {
    const { actors, send, deny } = await seed();
    const pending = send("c1", "in");
    next ? actors.set("c1", next) : actors.delete("c1");
    expect(await pending).toBeNull();
    await deny("c1");
  });
  it("cuts subject access on grant expiry and thread access on segment expiry", async () => {
    const { chat, clock, ref, q, send, deny, noCard } = await seed(40, 25);
    clock.at = 24;
    expect(chat.readMessage("c1", thread(), q)?.subject).toEqual(ref);
    const pending = send("c1", "p");
    clock.at = 25;
    expect(await pending).toBeNull();
    await noCard("c1");
    expect(chat.history("owner", thread())?.map((m) => m.id)).toEqual([q]);
    clock.at = 40;
    for (const a of ["owner", "c1"]) await deny(a);
  });
  it("blocks inheritance on c1->c2 handover and never revives on c2->c1", async () => {
    const s = await seed(70, 60);
    s.assign("c2", 1, 15, 30);
    s.clock.at = 14;
    expect(s.chat.readMessage("c1", thread(), s.q)?.subject).toEqual(s.ref);
    expect(s.chat.readMessage("c2", thread(), s.q)).toBeNull();
    const race = s.send("c1", "race");
    s.clock.at = 15;
    expect(await race).toBeNull();
    for (const a of ["c1", "owner"]) await s.deny(a);
    await s.noCard("c2", 2);
    s.clock.at = 30;
    s.assign("c1", 2, 30, 70);
    await s.deny("c1");
    await s.noCard("c1", 3);
    const fresh = s.share(65);
    const f = await s.send("owner", "f", { subject: fresh, revision: 3 });
    expect(s.chat.readMessage("c1", thread(3), f ?? "")?.subject).toEqual(
      fresh,
    );
  });
});

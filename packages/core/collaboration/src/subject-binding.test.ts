import { describe, expect, it } from "vitest";
import { Conversations } from "./conversations.ts";
import { directory, mobility, order } from "./fixtures.ts";
import { version } from "./version-card-fixtures.ts";

import type { SubjectReference } from "./version-cards.ts";

type Options = {
  code?: string;
  text?: string;
  replyTo?: string;
  subject?: SubjectReference;
};
const [base] = version().subjects;
if (!base) throw new Error("Missing subject");
const subject = (id: string, code: string) => ({ ...base, id, code });
const ref = (g: string, code: string): SubjectReference => ({
  grantId: g,
  subjectCode: code,
});
const onSubject = (g: string, code: string) => ({ subject: ref(g, code) });
const thread = (code: string) => ({ code, revision: 1 });
function setup() {
  const { resolve, now } = directory();
  const chat = new Conversations([mobility("A"), mobility("B")], resolve, now, [
    version("A", "a2", {
      subjects: [subject("s1", "M1"), subject("s2", "M2")],
    }),
    version("A", "a2-alt", { subjects: [subject("s3", "M3")], doubts: [] }),
    version("B", "b2", {
      subjects: [subject("s1", "M1"), subject("s4", "B9")],
    }),
  ]);
  for (const k of ["A", "B"]) chat.change("dispatch", order(k, "c1"));
  const share = (code: string, versionId: string) => {
    const p = chat.preview("owner", code, versionId, [], 60);
    const g = p ? chat.grant("owner", code, p.previewId) : null;
    if (!p || !g) throw new Error("Missing grant");
    return { p: p.previewId, g };
  };
  const send = (by: string, k: string, o: Options = {}) =>
    chat.send(by, { code: "A", revision: 1, key: k, text: k, ...o });
  const sent = async (by: string, k: string, o?: Options) =>
    (await send(by, k, o)) ?? expect.unreachable(k);
  const denied = async (by: string, k: string, o?: Options) =>
    expect(await send(by, k, o)).toBeNull();
  const read = (by: string, id: string, code = "A") =>
    chat.readMessage(by, thread(code), id);
  const ids = (by: string, code = "A") =>
    chat.history(by, thread(code))?.map((m) => m.id);
  return { chat, share, send, sent, denied, read, ids };
}

describe("subject binding", () => {
  it("isolates grants across mobilities, same-number versions and foreign subjects", async () => {
    const { share, sent, denied, read } = setup();
    const [a, b] = [share("A", "a2"), share("B", "b2")];
    await denied("owner", "p", onSubject(a.p, "M1"));
    await denied("owner", "xa", onSubject(b.g, "M1"));
    await denied("c1", "xb", { code: "B", ...onSubject(a.g, "M1") });
    for (const x of ["M3", "B9", "X9", "", " "])
      await denied("owner", `f${x}`, onSubject(a.g, x));
    const mA = await sent("owner", "a1", onSubject(a.g, "M1"));
    const mB = await sent("owner", "b1", {
      code: "B",
      ...onSubject(b.g, "M1"),
    });
    expect([read("c1", mA)?.subject, read("c1", mA, "B")]).toEqual([
      ref(a.g, "M1"),
      null,
    ]);
    await denied("c1", "xr", { code: "B", replyTo: mA });
    const alt = share("A", "a2-alt").g;
    await denied("owner", "old", onSubject(a.g, "M1"));
    await denied("owner", "miss", onSubject(alt, "M1"));
    const mAlt = await sent("owner", "alt", onSubject(alt, "M3"));
    expect(read("c1", mAlt)?.subject).toEqual(ref(alt, "M3"));
    expect(read("c1", mB, "B")?.subject).toEqual(ref(b.g, "M1"));
  });
  it("inherits subject on replyTo and blocks changing or adding it", async () => {
    const { share, sent, denied, read } = setup();
    const [gA, gB] = [share("A", "a2").g, share("B", "b2").g];
    const general = await sent("owner", "g0");
    await denied("c1", "g1", { replyTo: general, ...onSubject(gA, "M1") });
    const generalReply = await sent("c1", "g2", { replyTo: general });
    expect(read("owner", general)).toEqual({
      id: general,
      role: "student",
      at: 10,
      text: "g0",
      replyTo: null,
    });
    expect(read("owner", generalReply)).toEqual({
      id: generalReply,
      role: "coordinator",
      at: 10,
      text: "g2",
      replyTo: general,
    });
    const root = await sent("owner", "s0", onSubject(gA, "M1"));
    const r1 = await sent("c1", "s1", { replyTo: root });
    const r2 = await sent("owner", "s2", { replyTo: r1 });
    expect(read("owner", r1)?.subject).toEqual(ref(gA, "M1"));
    expect(read("c1", r2)?.subject).toEqual(ref(gA, "M1"));
    await denied("c1", "sw1", { replyTo: root, ...onSubject(gA, "M2") });
    await denied("owner", "sw2", { replyTo: r1, ...onSubject(gB, "M1") });
  });
  it("replaces and re-shares the same version without reviving branches", async () => {
    const { chat, share, sent, denied, read, ids } = setup();
    const g1 = share("A", "a2").g;
    const general = await sent("owner", "g");
    const m1 = await sent("owner", "m1", onSubject(g1, "M1"));
    const r1 = await sent("c1", "r1", { replyTo: m1 });
    const g2 = share("A", "a2-alt").g;
    expect([ids("c1"), ids("owner")]).toEqual([[general], [general, m1, r1]]);
    expect([read("c1", m1), read("c1", r1)]).toEqual([null, null]);
    expect(read("owner", r1)?.subject).toEqual(ref(g1, "M1"));
    await denied("owner", "o1", { replyTo: r1 });
    await denied("c1", "c1", { replyTo: m1 });
    const m2 = await sent("owner", "m2", onSubject(g2, "M3"));
    expect(chat.withdraw("owner", "A", g2)).toBe(true);
    await denied("owner", "o2", onSubject(g2, "M3"));
    await denied("c1", "c2", { replyTo: m2 });
    const g3 = share("A", "a2").g;
    expect([g3 === g1, ids("c1")]).toEqual([false, [general]]);
    expect([read("c1", m1), read("c1", m2)]).toEqual([null, null]);
    await denied("owner", "o3", { replyTo: m1 });
    await denied("c1", "c3", onSubject(g1, "M1"));
    const m3 = await sent("owner", "m3", onSubject(g3, "M1"));
    const r3 = await sent("c1", "r3", { replyTo: m3 });
    expect(ids("c1")).toEqual([general, m3, r3]);
    expect(ids("owner")).toEqual([general, m1, r1, m2, m3, r3]);
  });
  it("ignores mutation of input references and returned messages", async () => {
    const { chat, share, read } = setup();
    const gA = share("A", "a2").g;
    const subject = ref(gA, "M1");
    const cmd = { ...thread("A"), key: "mut", text: "Orig", subject };
    const p = chat.send("owner", cmd);
    Object.assign(subject, { grantId: "bad", subjectCode: "M2" });
    cmd.text = "Tampered";
    const id = await p;
    const [h, r] = [
      chat.history("owner", thread("A"))?.[0],
      id ? read("c1", id) : null,
    ];
    if (!id || !h?.subject || !r?.subject) throw new Error("Missing");
    [h.text, h.subject.grantId, h.subject.subjectCode] = ["x", "x", "M2"];
    [r.text, r.subject.grantId, r.subject.subjectCode] = ["y", "y", "M2"];
    const want = { text: "Orig", subject: ref(gA, "M1") };
    expect(chat.history("c1", thread("A"))?.[0]).toMatchObject(want);
    expect(read("owner", id)).toMatchObject(want);
  });
  it("rejects conflicting subject retries on the same key", async () => {
    const { chat, share, send, denied } = setup();
    const g1 = share("A", "a2").g;
    const k1 = (o?: Options) => send("owner", "k1", { text: "Check", ...o });
    const [a, b] = await Promise.all([
      k1(onSubject(g1, "M1")),
      k1(onSubject(g1, "M1")),
    ]);
    expect([typeof a, b, await k1(onSubject(g1, "M1"))]).toEqual([
      "string",
      a,
      a,
    ]);
    expect([await k1(onSubject(g1, "M2")), await k1()]).toEqual([null, null]);
    expect(await send("owner", "k2", { text: "Gen" })).toBeTypeOf("string");
    await denied("owner", "k2", { text: "Gen", ...onSubject(g1, "M1") });
    expect(await k1(onSubject(share("A", "a2").g, "M1"))).toBeNull();
    expect(chat.history("owner", thread("A"))).toHaveLength(2);
  });
});

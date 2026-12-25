import { describe, expect, it } from "vitest";
import { Conversations } from "./conversations.ts";
import { directory, mobility, order } from "./fixtures.ts";
import { version } from "./version-card-fixtures.ts";

const thread = { code: "A", revision: 1 };
const general = { ...thread, key: "general", text: "Term dates?" };

function setup() {
  const { resolve, now, clock } = directory();
  const chat = new Conversations([mobility("A")], resolve, now, [version()]);
  chat.change("dispatch", order());
  const preview = chat.preview("owner", "A", "a2", [], 50);
  const grantId = preview && chat.grant("owner", "A", preview.previewId);
  if (!grantId) throw new Error("Missing grant");
  return { chat, clock, subject: { grantId, subjectCode: "M1" } };
}

describe("subject conversation withdrawal", () => {
  it.each(["owner", "c1"])(
    "rejects an in-flight reply from %s and hides the entire branch from coordination",
    async (actor) => {
      const { chat, subject } = setup();
      const generalId = await chat.send("owner", general);
      const question = {
        ...thread,
        key: "question",
        text: "Lab hours?",
        subject,
      };
      const root = await chat.send("owner", question);
      if (!root || !generalId) throw new Error("Missing messages");
      const answer = {
        ...thread,
        key: "answer",
        text: "See timetable",
        replyTo: root,
      };
      const child = await chat.send("c1", answer);
      if (!child) throw new Error("Missing reply");
      const leaf = await chat.send("owner", {
        ...thread,
        key: "leaf",
        text: "Thanks",
        replyTo: child,
      });
      if (!leaf) throw new Error("Missing follow-up");
      for (const id of [root, child, leaf]) {
        expect(chat.readMessage("c1", thread, id)).toMatchObject({
          id,
          subject,
        });
      }
      expect(chat.search("c1", thread, "timetable")).toMatchObject({
        total: 1,
        items: [{ id: child }],
      });
      const reply = {
        ...thread,
        key: "later",
        text: "Follow-up",
        replyTo: leaf,
      };
      const pending = chat.send(actor, reply);
      expect(chat.withdraw("owner", "A", subject.grantId)).toBe(true);
      expect(await pending).toBeNull();
      expect(await chat.send(actor, reply)).toBeNull();
      expect(await chat.send("c1", answer)).toBeNull();
      expect(await chat.send("owner", question)).toBeNull();
      expect(chat.history("owner", thread)?.map((m) => m.id)).toEqual([
        generalId,
        root,
        child,
        leaf,
      ]);
      expect(chat.history("c1", thread)).toMatchObject([{ id: generalId }]);
      expect(chat.search("c1", thread, "")).toMatchObject({
        total: 1,
        items: [{ id: generalId }],
      });
      expect(chat.search("c1", thread, "timetable")).toEqual({
        total: 0,
        items: [],
      });
      for (const id of [root, child, leaf, "absent"]) {
        expect(chat.readMessage("c1", thread, id)).toBeNull();
      }
      expect(await chat.send("c1", { ...reply, replyTo: generalId })).toBeTypeOf(
        "string",
      );
    },
  );

  it("rechecks the grant when a new message or a retry is in flight", async () => {
    const { chat, clock, subject } = setup();
    const msg = { ...thread, key: "lab", text: "Lab", subject };
    const id = await chat.send("owner", msg);
    expect(id).toBeTypeOf("string");
    const retry = chat.send("owner", msg);
    const pending = chat.send("c1", msg);
    clock.at = 50;
    expect(await retry).toBeNull();
    expect(await pending).toBeNull();
    expect(chat.history("c1", thread)).toEqual([]);
    expect(chat.history("owner", thread)).toMatchObject([{ id }]);
  });
});

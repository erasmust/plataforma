import { describe, expect, it } from "vitest";
import { Conversations } from "./conversations.ts";
import { directory, mobility, order, person } from "./fixtures.ts";

function setup() {
  const { actors, clock, resolve, now } = directory();
  const chat = new Conversations(
    [mobility("A"), mobility("B"), mobility("C")],
    resolve,
    now,
  );
  chat.change("dispatch", order());
  chat.change("dispatch", order("B"));
  return { chat, actors, clock };
}
const thread = { code: "A", revision: 1 };
const question = { ...thread, key: "first", text: "Which term?" };
const response = {
  ...thread,
  key: "first",
  text: "Please check the calendar.",
};

describe("asynchronous conversation", () => {
  it("supports a question without a draft and a later reply after logout", async () => {
    const { chat, actors, clock } = setup();
    const id = await chat.send("owner", question);
    expect(id).toBeTypeOf("string");
    actors.delete("owner");
    expect(chat.history("owner", thread)).toBeNull();
    clock.at = 23;
    const reply = await chat.send("c1", { ...response, replyTo: id ?? "" });
    expect(reply).toBeTypeOf("string");
    actors.set("owner", person("owner", "student"));
    const messages = chat.history("owner", thread);
    expect(messages).toEqual([
      { id, role: "student", at: 10, text: question.text, replyTo: null },
      {
        id: reply,
        role: "coordinator",
        at: 23,
        text: response.text,
        replyTo: id,
      },
    ]);
    if (messages?.[0]) messages[0].text = "altered";
    expect(chat.history("c1", thread)?.[0]?.text).toBe(question.text);
  });
  it("snapshots the command and deduplicates concurrent and later retries", async () => {
    const { chat } = setup();
    const input = { ...question };
    const pending = chat.send("owner", input);
    input.text = "changed";
    const [a, b] = await Promise.all([pending, chat.send("owner", question)]);
    expect(a).toBeTruthy();
    expect(b).toBe(a);
    expect(await chat.send("owner", question)).toBe(a);
    expect(await chat.send("owner", input)).toBeNull();
    expect(
      await chat.send("owner", { ...question, replyTo: a ?? "" }),
    ).toBeNull();
    expect(chat.history("owner", thread)).toHaveLength(1);
  });
  it.each(["visitor", "other", "dispatch", "staff", "admin", "outside", "c2"])(
    "rejects both operations for %s",
    async (id) => {
      const { chat } = setup();
      await chat.send("owner", question);
      expect(chat.history(id, thread)).toBeNull();
      expect(await chat.send(id, response)).toBeNull();
    },
  );
  it("scopes replies, retries and reads to the case and the exact segment", async () => {
    const { chat } = setup();
    const id = await chat.send("owner", question);
    expect(chat.history("owner", { code: "B", revision: 1 })).toEqual([]);
    expect(
      await chat.send("c1", { ...response, code: "B", replyTo: id ?? "" }),
    ).toBeNull();
    expect(await chat.send("owner", { ...question, code: "B" })).not.toBe(id);
    chat.change("dispatch", order("A", "c2", 1));
    expect(chat.history("c1", thread)).toBeNull();
    expect(chat.history("owner", thread)).toBeNull();
    expect(chat.history("c2", { code: "A", revision: 2 })).toEqual([]);
    expect(await chat.send("owner", question)).toBeNull();
    chat.change("dispatch", order("A", "c1", 2));
    expect(chat.history("c1", thread)).toBeNull();
    expect(chat.history("c1", { code: "A", revision: 3 })).toEqual([]);
    expect(
      await chat.send("c1", { ...response, revision: 3, replyTo: id ?? "" }),
    ).toBeNull();
  });
  it.each(["owner", "c1"])(
    "cancels the pending message from %s on reassignment",
    async (id) => {
      const { chat } = setup();
      const pending = chat.send(id, question);
      chat.change("dispatch", order("A", "c2", 1));
      expect(await pending).toBeNull();
      expect(chat.history("c2", { code: "A", revision: 2 })).toEqual([]);
    },
  );
  it("rejects a pending send on loss of the second factor and permits one retry after verification", async () => {
    const { chat, actors } = setup();
    const pending = chat.send("c1", response);
    actors.set(
      "c1",
      person("c1", "coordinator", { secondFactorVerified: false }),
    );
    expect(await pending).toBeNull();
    expect(chat.history("c1", thread)).toBeNull();
    expect(await chat.send("c1", response)).toBeNull();
    expect(chat.history("owner", thread)).toEqual([]);
    actors.set("c1", person("c1", "coordinator"));
    expect(await chat.send("c1", response)).toBeTruthy();
    expect(chat.history("owner", thread)).toHaveLength(1);
  });
  it("checks expiry, revocation and role changes at commit", async () => {
    const { chat, actors, clock } = setup();
    let pending = chat.send("owner", question);
    actors.set("c1", person("c1", "coordinator", { revoked: true }));
    expect(await pending).toBeNull();
    expect(chat.history("owner", thread)).toBeNull();
    actors.set("c1", person("c1", "coordinator"));
    pending = chat.send("c1", response);
    actors.set("c1", person("c1", "admin"));
    expect(await pending).toBeNull();
    actors.set("c1", person("c1", "coordinator"));
    expect(chat.history("owner", thread)).toEqual([]);
    pending = chat.send("owner", question);
    clock.at = 70;
    expect(await pending).toBeNull();
    expect(chat.history("owner", thread)).toBeNull();
    expect(chat.history("c1", thread)).toBeNull();
  });
  it("denies missing assignment, empty text, empty key and invalid replies", async () => {
    const { chat } = setup();
    for (const override of [
      { code: "C" },
      { code: "unknown" },
      { text: " " },
      { key: " " },
      { replyTo: "" },
    ])
      expect(await chat.send("owner", { ...question, ...override })).toBeNull();
    expect(chat.history("owner", thread)).toEqual([]);
  });
});

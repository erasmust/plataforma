import { randomUUID } from "node:crypto";
import { Assignments } from "./assignments.ts";

type Thread = { code: string; revision: number };
type Send = Thread & { key: string; text: string; replyTo?: string };
type Message = {
  id: string;
  role: "student" | "coordinator";
  at: number;
  text: string;
  replyTo: string | null;
};
type Entry = Thread & { by: string; key: string; message: Message };

export class Conversations extends Assignments {
  readonly #messages: Entry[] = [];

  #entries({ code, revision }: Thread) {
    return this.#messages.filter(
      (e) => e.code === code && e.revision === revision,
    );
  }

  history(id: string, thread: Thread) {
    const { code, revision } = thread;
    const access = this.access(id, code, "rehearsal.history");
    if (!access?.assignment || access.assignment.revision !== revision)
      return null;
    return this.#entries({ code, revision }).map((e) => ({ ...e.message }));
  }

  async send(id: string, command: Send) {
    const { code, revision, key, text, replyTo } = command;
    if (
      typeof text !== "string" ||
      !text.trim() ||
      typeof key !== "string" ||
      !key.trim() ||
      (replyTo !== undefined && typeof replyTo !== "string")
    )
      return null;
    const first = this.access(id, code, "rehearsal.send");
    if (!first?.assignment || first.assignment.revision !== revision)
      return null;

    // Model an in-flight write in the isolated store. Reauthorize before the synchronous commit.
    await Promise.resolve();
    const access = this.access(id, code, "rehearsal.send");
    if (
      !access?.assignment ||
      access.assignment.revision !== revision ||
      first.actor.membershipId !== access.actor.membershipId ||
      first.actor.role !== access.actor.role
    )
      return null;
    const role = access.actor.role;
    if (role !== "student" && role !== "coordinator") return null;
    const entries = this.#entries({ code, revision });
    if (replyTo !== undefined && !entries.some((e) => e.message.id === replyTo))
      return null;
    const prior = entries.find((e) => e.by === id && e.key === key);
    if (prior)
      return prior.message.text === text &&
        prior.message.replyTo === (replyTo ?? null)
        ? prior.message.id
        : null;

    const message: Message = {
      id: randomUUID(),
      role,
      at: access.at,
      text,
      replyTo: replyTo ?? null,
    };
    this.#messages.push({ code, revision, by: id, key, message });
    return message.id;
  }
}

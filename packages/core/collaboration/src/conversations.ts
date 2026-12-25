import { randomUUID } from "node:crypto";
import { authorize } from "@ea/identity";
import { type SubjectReference, VersionCards } from "./version-cards.ts";

type Thread = { code: string; revision: number };
type Send = Thread & {
  key: string;
  text: string;
  replyTo?: string;
  subject?: SubjectReference;
};
type Message = {
  id: string;
  role: "student" | "coordinator";
  at: number;
  text: string;
  replyTo: string | null;
  subject?: SubjectReference;
};
type Entry = Thread & { by: string; key: string; message: Message };

function sameSubject(a?: SubjectReference, b?: SubjectReference) {
  return a?.grantId === b?.grantId && a?.subjectCode === b?.subjectCode;
}

function validMessage(key: string, text: string, replyTo: string | undefined) {
  return (
    typeof text === "string" &&
    !!text.trim() &&
    typeof key === "string" &&
    !!key.trim() &&
    (replyTo === undefined || typeof replyTo === "string")
  );
}

function retryId(
  prior: Message,
  text: string,
  replyTo: string | undefined,
  subject: SubjectReference | undefined,
) {
  return prior.text === text &&
    sameSubject(prior.subject, subject) &&
    prior.replyTo === (replyTo ?? null)
    ? prior.id
    : null;
}

export class Conversations extends VersionCards {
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
    const includeUnshared = authorize(
      access.actor,
      "rehearsal.history.unshared",
      {
        ...access.mobility,
        kind: "rehearsalCase",
        assignment: access.assignment,
      },
      new Date(access.at),
    ).allowed;
    return this.#entries({ code, revision })
      .filter(
        ({ message }) =>
          !message.subject ||
          includeUnshared ||
          this.hasSharedSubject(code, revision, access.at, message.subject),
      )
      .map(({ message }) => structuredClone(message));
  }

  readMessage(id: string, thread: Thread, messageId: string) {
    return this.history(id, thread)?.find((m) => m.id === messageId) ?? null;
  }

  search(id: string, thread: Thread, query: string) {
    const visible = this.history(id, thread);
    if (!visible || typeof query !== "string") return null;
    const term = query.toLowerCase();
    const items = visible.filter((m) => m.text.toLowerCase().includes(term));
    return { total: items.length, items };
  }

  #resolveSubject(
    thread: Thread,
    replyTo: string | undefined,
    requested: SubjectReference | undefined,
  ) {
    const parent =
      replyTo === undefined
        ? undefined
        : this.#entries(thread).find((e) => e.message.id === replyTo)?.message;
    if (replyTo !== undefined && !parent) return null;
    if (requested === undefined) return parent?.subject;
    if (!requested || typeof requested !== "object" || Array.isArray(requested))
      return null;
    const { grantId, subjectCode } = requested;
    if (typeof grantId !== "string" || typeof subjectCode !== "string")
      return null;
    const ref = { grantId, subjectCode };
    if (parent && !sameSubject(parent.subject, ref)) return null;
    return ref;
  }

  async send(id: string, command: Send) {
    const { code, revision, key, text, replyTo } = command;
    if (!validMessage(key, text, replyTo)) return null;
    const first = this.access(id, code, "rehearsal.send");
    if (!first?.assignment || first.assignment.revision !== revision)
      return null;
    const subject = this.#resolveSubject(
      { code, revision },
      replyTo,
      command.subject,
    );
    if (
      subject === null ||
      (subject && !this.hasSharedSubject(code, revision, first.at, subject))
    )
      return null;

    // Model an in-flight write in the isolated store. Reauthorize before the synchronous commit.
    await Promise.resolve();
    const access = this.access(id, code, "rehearsal.send");
    if (
      !access?.assignment ||
      access.assignment.revision !== revision ||
      (subject && !this.hasSharedSubject(code, revision, access.at, subject)) ||
      first.actor.membershipId !== access.actor.membershipId ||
      first.actor.role !== access.actor.role
    )
      return null;
    const role = access.actor.role;
    if (role !== "student" && role !== "coordinator") return null;
    const entries = this.#entries({ code, revision });
    const prior = entries.find((e) => e.by === id && e.key === key);
    if (prior) return retryId(prior.message, text, replyTo, subject);

    const message: Message = {
      id: randomUUID(),
      role,
      at: access.at,
      text,
      replyTo: replyTo ?? null,
      ...(subject ? { subject } : {}),
    };
    this.#messages.push({ code, revision, by: id, key, message });
    return message.id;
  }
}

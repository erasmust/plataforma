"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { flushSync } from "react-dom";
import { CopyTable } from "../_frame/copy-table";
import { SELECT_CLASS, TEXT_ACTION } from "../proposal-ui";
import {
  firstQuestion,
  groupMessages,
  orderQuestions,
  type Question,
  type Recipient,
  type Target,
} from "./questions";
import { type Lang, speaker, type Trip, writeMessage } from "./say";

type Sites = { origin: string | null; destination: string | null };

/** Nobody expects a Spanish email at the destination by default. */
const languageFor = (to: Recipient): Lang =>
  to === "coordinacion" ? "es" : "en";

/** The gaps to fill in are marked, so none is sent by mistake. */
function WithGaps({ text }: { text: string }) {
  let at = 0;
  return text.split(/(\[[^\]]+\])/).map((part) => {
    const key = at;
    at += part.length;
    return part.startsWith("[") && part !== "[…]" ? (
      <mark
        key={key}
        className="rounded-sm bg-accent-soft font-semibold text-accent-text"
      >
        {part}
      </mark>
    ) : (
      <span key={key}>{part}</span>
    );
  });
}

/**
 * «Pregunta ya escrita» (M6-34): the messages the student copies and sends
 * from their own mail. Who gets each question can be changed here; the choice
 * stays in the page and nothing goes to the server.
 */
export function WrittenQuestions({
  questions,
  trip,
  sites,
}: {
  questions: Question[];
  trip: Trip;
  sites: Sites;
}) {
  const t = useTranslations("StudentBrief");
  const id = useId();
  const [targets, setTargets] = useState<Record<string, Target>>({});
  const [languages, setLanguages] = useState<Record<string, Lang>>({});
  const say = speaker(t, "es");
  const messages = groupMessages(questions, targets);
  const asked = orderQuestions(
    questions.filter((q) => targets[q.id] !== "nadie"),
  );
  // One left out stays where it was, so it can be asked again.
  const shown = [...asked];
  questions.forEach((q, i) => {
    if (targets[q.id] === "nadie") shown.splice(i, 0, q);
  });
  const priority = firstQuestion(asked);

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby={`${id}-order`} className="flex flex-col gap-2">
        <h3 id={`${id}-order`} className="font-semibold">
          {t("orderTitle")}
        </h3>
        <p role="status" className="text-pretty">
          {priority
            ? t("order", {
                kind: priority.kind,
                courses:
                  priority.kind === "primero"
                    ? say.list.format(priority.courses)
                    : "",
                many:
                  priority.kind === "primero" && priority.courses.length > 1
                    ? "true"
                    : "false",
                credits:
                  priority.kind === "primero" || priority.kind === "iguales"
                    ? say.amount(priority.credits)
                    : "",
              })
            : t("allSkipped")}
        </p>
        <ol
          aria-label={t("orderLabel")}
          className="mt-2 flex flex-col divide-y border-y"
        >
          {shown.map((q) => {
            const lead = say.lead(q, trip.academicYear);
            return (
              <li
                key={q.id}
                className="grid gap-x-6 gap-y-2 py-3 sm:grid-cols-[minmax(0,1fr)_260px]"
              >
                <span className="min-w-0">
                  <span className="block text-pretty wrap-break-word">
                    {lead}
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {q.credits
                      ? t("unlocks", { credits: say.amount(q.credits) })
                      : q.unlocks.length === 0
                        ? t("unlocksAll")
                        : null}
                  </span>
                </span>
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                  {t("target")}
                  <select
                    aria-label={t("targetFor", { question: lead })}
                    value={targets[q.id] ?? q.to}
                    onChange={(e) => {
                      const select = e.currentTarget;
                      const value = select.value as Target;
                      // The new order may move it, and that loses the focus.
                      flushSync(() =>
                        setTargets({ ...targets, [q.id]: value }),
                      );
                      select.focus();
                    }}
                    className={`${SELECT_CLASS} text-foreground`}
                  >
                    {[...q.options, "nadie" as const].map((value) => (
                      <option key={value} value={value}>
                        {t("recipient", { value })}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            );
          })}
        </ol>
      </section>

      {messages.map((message, i) => {
        const lang = languages[message.key] ?? languageFor(message.to);
        const { subject, body } = writeMessage(t, lang, trip, message);
        const site =
          message.to === "coordinacion"
            ? { href: sites.origin, label: t("findHome") }
            : message.to === "oficina"
              ? { href: sites.destination, label: t("findHost") }
              : { href: message.teacherOf?.href, label: t("findTeacher") };
        return (
          <article
            key={message.key}
            aria-labelledby={`${id}-to-${i}`}
            className="flex flex-col gap-4 rounded-lg border bg-surface px-5 py-5 sm:px-7"
          >
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
              <div className="min-w-0">
                <h3
                  id={`${id}-to-${i}`}
                  className="font-semibold text-pretty wrap-break-word"
                >
                  <span className="font-normal text-muted-foreground">
                    {t("to")}:{" "}
                  </span>
                  {t("toName", {
                    value: message.to,
                    origin: trip.origin,
                    destination: trip.destination,
                    course: message.teacherOf?.title ?? "",
                  })}
                </h3>
                {site.href ? (
                  <a
                    href={site.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={TEXT_ACTION}
                  >
                    {site.label}
                    <span className="sr-only"> {t("newTab")}</span>
                  </a>
                ) : null}
              </div>
              <fieldset className="flex rounded-md border">
                <legend className="sr-only">{t("language")}</legend>
                {(["es", "en"] as const).map((value) => (
                  <label
                    key={value}
                    className="flex min-h-11 cursor-pointer items-center rounded-md px-3 text-sm has-checked:bg-accent-soft has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring md:pointer-fine:min-h-9"
                  >
                    <input
                      type="radio"
                      name={`${id}-lang-${i}`}
                      value={value}
                      checked={lang === value}
                      onChange={() =>
                        setLanguages({ ...languages, [message.key]: value })
                      }
                      className="sr-only"
                    />
                    {t(value === "es" ? "spanish" : "english")}
                  </label>
                ))}
              </fieldset>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">{t("subject")}</p>
              <p lang={lang} className="font-medium wrap-break-word">
                {subject}
              </p>
              <CopyTable
                label={t("copySubject")}
                done={t("copied")}
                text={subject}
              />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">{t("message")}</p>
              <p
                lang={lang}
                data-message-body
                className="mt-1 rounded-md bg-stone px-4 py-3.5 whitespace-pre-wrap wrap-anywhere"
              >
                <WithGaps text={body} />
              </p>
              <CopyTable
                label={t("copyMessage")}
                done={t("copied")}
                text={body}
              />
              <p className="text-sm text-pretty text-muted-foreground">
                {t("gaps")}
              </p>
            </div>
          </article>
        );
      })}
    </div>
  );
}

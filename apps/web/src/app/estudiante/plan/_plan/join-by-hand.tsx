"use client";

import type { ProposalBlockItem } from "@ea/mobility";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { normalizeSearchText } from "../../asignaturas/courses-model";
import { itemKey } from "./join";
import { usePlan } from "./plan-actions";

/** A course to join, with the languages of its guide already in Spanish. */
export type HandCourse = ProposalBlockItem & { languages: string };

const SHOWN = 8;
const OPEN_EVENT = "plan:join-by-hand";
let openOnRender = false;

/** The port of a course opens this panel, now or after it is selected. */
export function requestJoinByHand(selected: boolean) {
  if (selected) window.dispatchEvent(new Event(OPEN_EVENT));
  else openOnRender = true;
}

/**
 * «Unir con otra»: any course of the destination with a published guide, by
 * the student's own judgement. The block is stored as «sin evaluar».
 */
export function JoinByHand({
  originKey,
  courses,
  stay,
  used,
  joined,
  whole,
  taken,
}: {
  originKey: string;
  courses: readonly HandCourse[];
  /** Semester of the stay: what is taught in the other one goes last. */
  stay: string | null;
  /** Already joined to this course. */
  used: readonly string[];
  /** It has a block, which changes if another course is added. */
  joined: boolean;
  /** A sourced rule says that a match counts whole or not at all. */
  whole: boolean;
  /** In another block: joining it merges both. */
  taken: readonly string[];
}) {
  const t = useTranslations("StudentPlan");
  const plan = usePlan();
  const id = useId();
  const [open, setOpen] = useState(false);
  /** Counts the requests to write here, answered once the panel is open. */
  const [asked, setAsked] = useState(0);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each course
  useEffect(() => {
    const show = () => {
      openOnRender = false;
      setOpen(true);
      setAsked((n) => n + 1);
    };
    if (openOnRender) show();
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, [originKey]);
  useEffect(() => {
    if (asked > 0) input.current?.focus();
  }, [asked]);

  const words = normalizeSearchText(query).split(" ").filter(Boolean);
  const matches = courses.filter((c) => {
    if (used.includes(itemKey(c))) return false;
    const text = normalizeSearchText(`${c.code} ${c.title}`);
    return words.every((word) => text.includes(word));
  });
  const busy = (c: ProposalBlockItem) => taken.includes(itemKey(c));
  const away = (c: ProposalBlockItem) =>
    (stay === "S1" && c.period === "S2") ||
    (stay === "S2" && c.period === "S1");
  // What is free and is taught during the stay comes first.
  const rank = (c: HandCourse) => (busy(c) ? 2 : 0) + (away(c) ? 1 : 0);
  const found = matches.toSorted((a, b) => rank(a) - rank(b));

  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/hand border-t"
    >
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        {t(joined ? "addByHand" : "joinByHand")}
        <Icon
          name="chevron"
          size={18}
          className="text-muted-foreground transition-transform group-open/hand:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-2 pb-3">
        <p className="text-sm text-pretty text-muted-foreground">
          {joined
            ? t("addByHandNote", { whole: String(whole) })
            : t("joinByHandNote")}
        </p>
        <label htmlFor={id} className="sr-only">
          {t("searchCourse")}
        </label>
        <input
          ref={input}
          id={id}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("searchCourse")}
          className="min-h-11 rounded-md border border-border-control bg-surface px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-9 md:text-sm"
        />
        <p role="status" className="text-xs text-muted-foreground">
          {t("coursesFound", {
            shown: Math.min(SHOWN, found.length),
            total: found.length,
          })}
        </p>
        <ul className="flex flex-col">
          {/* The draft stores the course alone: it refuses anything else. */}
          {found.slice(0, SHOWN).map(({ languages, ...course }) => (
            <li key={itemKey(course)}>
              <button
                type="button"
                aria-disabled={plan.busy || undefined}
                onClick={() => plan.joinCourses(originKey, course)}
                className="flex min-h-12 w-full items-center justify-between gap-3 rounded-sm py-1.5 text-left hover:bg-stone focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-60"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium wrap-break-word">
                    {course.title}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t("courseFacts", {
                      credits: formatCredits(course.creditsValue),
                      system: course.creditsSystem,
                      code: course.code,
                    })}
                    <span className="block">
                      {t("period", { value: course.period })},{" "}
                      {languages || t("languageUnknown")}
                      {away(course) ? `. ${t("otherSemester")}` : null}
                    </span>
                    {busy(course) ? (
                      <span className="block">{t("courseTaken")}</span>
                    ) : null}
                  </span>
                </span>
                <Icon name="plus" size={18} className="shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

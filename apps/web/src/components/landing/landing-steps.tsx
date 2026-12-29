import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StatusLabel } from "./status-label";

const RING = 2 * Math.PI * 42;

/** The four steps, each with a small drawing of what the student sees. */
export function LandingSteps() {
  const t = useTranslations("Home");
  const row = (name: ReactNode, value: ReactNode) => (
    <li className="flex min-h-11 items-center justify-between gap-4 border-t py-2 first:border-t-0">
      <span className="font-semibold">{name}</span>
      {value}
    </li>
  );
  const scenes: ReactNode[] = [
    <p key="1" className="text-[19px] leading-[1.75] text-muted-foreground">
      {t.rich("step1Scene", {
        b: (chunks) => (
          <strong className="border-b-2 border-accent-text font-semibold text-foreground">
            {chunks}
          </strong>
        ),
      })}
    </p>,
    <ul key="2" className="text-body">
      {row(t("step2CourseA"), <StatusLabel status="recommended" />)}
      {row(t("step2CourseB"), <StatusLabel status="conditional" />)}
      {row(t("step2CourseC"), <StatusLabel status="recommended" />)}
    </ul>,
    <div key="3" className="flex items-center gap-5 sm:gap-6">
      <svg
        viewBox="0 0 100 100"
        className="size-24 shrink-0 sm:size-28 -rotate-90"
        fill="none"
        strokeWidth="11"
        aria-hidden="true"
      >
        <circle cx="50" cy="50" r="42" className="stroke-fit-rest" />
        <circle
          cx="50"
          cy="50"
          r="42"
          className="stroke-accent-text"
          strokeDasharray={`${RING * 0.6} ${RING}`}
        />
      </svg>
      <p className="text-body">
        <strong className="block font-data text-[24px] leading-8 sm:text-[28px] sm:leading-9 font-semibold tracking-[-0.03em]">
          {t("step3Credits")}
        </strong>
        <span className="text-muted-foreground">{t("step3Left")}</span>
      </p>
    </div>,
    <div key="4">
      <p className="text-sm font-semibold">{t("unofficialMark")}</p>
      <ul className="mt-1 text-body">
        {row(t("step4TableA"), <Copied>{t("step4Copy")}</Copied>)}
        {row(t("step4TableB"), <Copied>{t("step4Copy")}</Copied>)}
      </ul>
    </div>,
  ];
  return (
    <ol className="mt-8 grid gap-4 md:grid-cols-2 sm:gap-5">
      {scenes.map((scene, index) => {
        const n = (index + 1) as 1 | 2 | 3 | 4;
        return (
          <li
            key={n}
            className="flex flex-col overflow-hidden rounded-lg border bg-surface"
          >
            {/* The text below says the same: the drawing is an example. */}
            <div
              aria-hidden="true"
              className="flex min-h-52 items-center border-b bg-soft px-5 py-6 sm:px-8 [&>*]:w-full"
            >
              {scene}
            </div>
            <div className="px-5 py-6 sm:px-8">
              <h3 className="text-[21px] leading-7 font-semibold tracking-[-0.02em]">
                {t(`step${n}Title`)}
              </h3>
              <p className="mt-2 max-w-[56ch] text-base text-muted-foreground">
                {t(`step${n}Body`)}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Copied({ children }: { children: ReactNode }) {
  return (
    <span className="text-sm font-semibold text-accent-text">{children}</span>
  );
}

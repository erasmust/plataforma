import { getTranslations } from "next-intl/server";
import { CARD } from "./ui";

/** A grey bar of the given size (decorative). */
function Bone({ className }: { className: string }) {
  return (
    <div
      className={`max-w-full rounded-sm bg-stone motion-safe:animate-pulse ${className}`}
    />
  );
}

/**
 * Shape of the student home while its data loads (ficha, section 6): the
 * main piece, «Tu semestre» and the dates in their places, so little moves
 * when the content arrives. Selecting another cell or destination keeps the
 * current page instead (React keeps what is on screen during a navigation).
 */
export async function HomeSkeleton() {
  const t = await getTranslations("StudentHome");
  return (
    <div role="status" className="@container">
      <span className="sr-only">{t("loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-6">
        <Bone className="h-4 w-28" />
        <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_296px]">
          <div className={`flex flex-col gap-4 p-5 sm:p-7 ${CARD}`}>
            <Bone className="h-10 w-4/5" />
            <Bone className="h-10 w-1/2" />
            <Bone className="h-5 w-3/4" />
            <Bone className="mt-2 h-11 w-40 rounded-md" />
            <Bone className="mt-4 h-10 w-full" />
          </div>
          <div className={`hidden flex-col gap-4 p-6 @4xl:flex ${CARD}`}>
            <Bone className="h-6 w-40" />
            {[1, 2, 3].map((n) => (
              <Bone key={n} className="h-12 w-full rounded-md" />
            ))}
          </div>
          <div
            className={`flex flex-col gap-4 p-5 sm:p-6 @4xl:col-span-2 ${CARD}`}
          >
            <Bone className="h-6 w-56" />
            {[1, 2, 3, 4, 5].map((n) => (
              <Bone key={n} className="h-10 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

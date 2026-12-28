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
 * Shape of the student home while its data loads: every block in its place,
 * so little moves when the content arrives. Selecting another cell or
 * destination keeps the current page instead (React keeps what is on screen
 * during a navigation).
 */
export async function HomeSkeleton() {
  const t = await getTranslations("StudentHome");
  return (
    <div role="status" className="@container/home">
      <span className="sr-only">{t("loading")}</span>
      <div
        aria-hidden="true"
        className="grid min-h-screen @min-[820px]/home:grid-cols-[minmax(0,1fr)_276px] @min-[1000px]/home:grid-cols-[minmax(0,1fr)_316px]"
      >
        <div className="mx-auto flex w-full max-w-[1240px] min-w-0 flex-col gap-5 px-4 pt-4 pb-11 sm:px-5 sm:pt-[22px] @min-[1000px]/home:px-7">
          <div className={`h-[46px] ${CARD}`} />
          <Bone className="-mt-1.5 h-8 w-3/5" />
          <Bone className="h-5 w-4/5" />
          <div className={`overflow-hidden ${CARD}`}>
            <div className="grid min-h-[264px] @min-[600px]/home:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
              <div className="flex flex-col gap-3 self-center px-7 py-[26px]">
                <Bone className="h-9 w-4/5" />
                <Bone className="h-9 w-1/2" />
                <Bone className="h-5 w-3/4" />
                <Bone className="mt-2 h-9 w-36 rounded-md" />
              </div>
              <div className="bg-stone @max-[600px]/home:hidden" />
            </div>
            <div className="h-[62px] border-t" />
          </div>
          <div className="grid gap-5 @min-[1130px]/home:grid-cols-[minmax(0,1.32fr)_minmax(0,1fr)]">
            {[1, 2].map((card) => (
              <div
                key={card}
                className={`flex flex-col gap-4 px-5 py-[18px] ${CARD}`}
              >
                <Bone className="h-5 w-40" />
                {[1, 2, 3, 4].map((n) => (
                  <Bone key={n} className="h-11 w-full" />
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="hidden flex-col gap-5 border-l bg-surface px-[22px] pt-[26px] @min-[820px]/home:flex">
          <Bone className="h-5 w-32" />
          <Bone className="h-[190px] w-full" />
          <Bone className="h-5 w-36" />
          <Bone className="h-11 w-full" />
        </div>
      </div>
    </div>
  );
}

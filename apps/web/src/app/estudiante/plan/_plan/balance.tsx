import { type BalanceDoubt, semesterTotals } from "@ea/engine";
import type { ProposalBlock } from "@ea/mobility";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { formatCredits } from "../../_home/hero";
import { VERDICT_TEXT, VerdictIcon } from "../../_home/status-icon";
import { joinCourses } from "../../analisis/_motor/motor-header";
import { minimumVerdict } from "../imprevistos/_fallback/copy";
import { DoubtText, Quote } from "../imprevistos/_fallback/fallback-screen";
import { changeText, fitsOf, titles, wordText } from "./balance-copy";
import { Arrived, BalanceOptions, IfItFails } from "./balance-options";
import type { LoadedBalance } from "./load-balance";
import { ChangeButton } from "./plan-actions";

const STATE = {
  igual: "cumple",
  excepcion: "no_se_puede_comprobar",
  fuera: "no_cumple",
} as const;

type Credits = { amount: string; system: string };
/** Both totals, what the centre asks and, folded, how to bring them closer. */
export async function BalanceStrip({
  balance,
  showOptions,
}: {
  balance: LoadedBalance;
  /** The student opened them: until then nothing is looked for. */
  showOptions: boolean;
}) {
  const t = await getTranslations("StudentBalance");
  const { note, semester } = balance;
  const { totals, unknown, balance: compared } = semester;
  const amount = ({ amount: credits, system }: Credits) =>
    t("credits", { credits: formatCredits(credits), system });
  const state = compared && STATE[compared.state];
  const searching = (
    <p className="pb-1 text-muted-foreground">{t("searching")}</p>
  );
  return (
    <section
      aria-labelledby="cuadre"
      className="mt-3 flex flex-col gap-x-5 border-t pt-2.5 @min-[620px]/plan:flex-row @min-[620px]/plan:flex-wrap"
    >
      <h2 id="cuadre" className="sr-only">
        {t("title")}
      </h2>
      <div className="min-w-0 @min-[620px]/plan:flex-[1_1_320px]">
        {totals ? (
          <p className="flex flex-wrap items-center gap-x-3">
            <span className="text-pretty">
              {t.rich("totals", {
                destination: amount(totals.destination),
                origin: amount(totals.origin),
                b: (text) => (
                  <strong className="font-semibold tabular-nums">{text}</strong>
                ),
              })}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-semibold ${state ? VERDICT_TEXT[state] : ""}`}
            >
              {state ? <VerdictIcon verdict={state} /> : null}
              {t("state", {
                state: totals.difference.amount === "0" ? "igual" : "otro",
                difference: amount(totals.difference),
              })}
            </span>
          </p>
        ) : (
          <p className="text-pretty">{t(`unknown_${unknown ?? "creditos"}`)}</p>
        )}
        <p className="text-sm text-pretty text-muted-foreground">
          {!note
            ? t("ruleUnknown")
            : totals && !compared
              ? t("ruleOtherSystem", { system: note.system })
              : t("rule", {
                  state: compared?.state ?? "vacio",
                  maximum: amount({
                    amount: note.maximum,
                    system: note.system,
                  }),
                })}
        </p>
      </div>
      {note ? (
        <div className="flex flex-wrap gap-x-5 @min-[620px]/plan:contents">
          <div className="has-[[open]]:basis-full">
            <Quote
              label={t("readRule")}
              text={note.quotes}
              url={note.sourceUrl}
              readOn={note.readOn}
            />
          </div>
          {compared && compared.state !== "igual" ? (
            <BalanceOptions
              asked={showOptions}
              label={t("options")}
              searching={t("searching")}
            >
              {showOptions ? (
                <IfItFails message={t("searchFailed")} retry={t("searchAgain")}>
                  <Suspense fallback={searching}>
                    <Proposals balance={balance} />
                  </Suspense>
                </IfItFails>
              ) : (
                searching
              )}
            </BalanceOptions>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

async function Proposals({ balance }: { balance: LoadedBalance }) {
  const t = await getTranslations("StudentBalance");
  const { list, items, kept } = await balance.proposals();
  const summary =
    list.length > 0
      ? t("proposals", { count: list.length, fits: fitsOf(list) })
      : t("noProposals", { kept: String(kept) });
  if (list.length === 0)
    return (
      <p className="pb-1 text-pretty text-muted-foreground">
        {summary}
        <Arrived text={summary} />
      </p>
    );
  return (
    <>
      <p className="pb-2 text-pretty">
        {summary}
        <Arrived text={summary} />
      </p>
      <ul className="grid gap-x-6 @min-[760px]/plan:grid-cols-[repeat(auto-fit,minmax(230px,1fr))]">
        {list.map((p) => {
          const brought = (side: "origin" | "destination") => {
            const keys = p.changes.flatMap((c) => c.in[side].map((x) => x.key));
            return items[side].filter((i) => keys.includes(i.courseId ?? ""));
          };
          return (
            <Proposal
              key={p.id}
              proposal={p}
              items={{
                origin: brought("origin"),
                destination: brought("destination"),
              }}
            />
          );
        })}
      </ul>
    </>
  );
}

async function Proposal({
  proposal,
  items,
}: {
  proposal: Awaited<ReturnType<LoadedBalance["proposals"]>>["list"][number];
  items: Awaited<ReturnType<LoadedBalance["proposals"]>>["items"];
}) {
  const t = await getTranslations("StudentBalance");
  const { balance, changes, doubts } = proposal;
  const amount = ({ amount: credits, system }: Credits) =>
    t("credits", { credits: formatCredits(credits), system });
  const figures = {
    destination: formatCredits(balance.destination.amount),
    origin: amount(balance.origin),
    difference: amount(balance.difference),
    state: balance.state,
  };
  const sentence = changes
    .flatMap(changeText)
    .map(({ key, values }) => t(key, values))
    .join(" ");
  const words = changes.flatMap((c) => c.words).slice(0, WORDS);
  return (
    <li className="flex flex-col gap-1 border-t py-3">
      <h3 className="font-sans text-base font-semibold text-pretty wrap-break-word text-foreground">
        {sentence}
      </h3>
      <p className="text-pretty">{t("after", figures)}</p>
      {changes.map((c) =>
        c.evaluated ? (
          <p key={c.evaluated.blockId} className="text-pretty">
            {t("evaluated", { status: c.evaluated.status })}
          </p>
        ) : null,
      )}
      {words.length > 0 ? (
        <p className="text-pretty wrap-break-word text-muted-foreground">
          {t("words", { words: words.map(wordText).join(", ") })}
        </p>
      ) : null}
      {doubts.length > 0 ? (
        <ul className="mb-1 list-disc pl-5 text-muted-foreground">
          {doubts.map((d, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: doubts have no id and keep their order
              key={`${d.code}:${i}`}
              className="text-pretty wrap-break-word"
            >
              <Doubt doubt={d} />
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-auto">
        <ChangeButton
          changes={proposal.stored}
          items={items}
          done={{ kind: "changed", courses: t("applied", figures) }}
        >
          {t("apply")}
          <span className="sr-only">{sentence}</span>
        </ChangeButton>
      </div>
    </li>
  );
}

/** Words in common that each combination shows. */
const WORDS = 4;

async function Doubt({ doubt: d }: { doubt: BalanceDoubt }) {
  const t = await getTranslations("StudentBalance");
  switch (d.code) {
    case "sin_evaluar":
      return t("doubt_sin_evaluar");
    case "sale_tuya":
    case "no_elegida":
    case "pierde_evaluacion":
      return t(`doubt_${d.code}`, {
        courses: joinCourses(d.courses),
        count: d.courses.length,
      });
    case "va_entera":
      return t("doubt_va_entera", {
        origin: joinCourses(d.origin),
        destination: joinCourses(d.destination),
        count: d.origin.length,
      });
    case "minimo": {
      const tf = await getTranslations("StudentFallback");
      return tf("alternativeMinimum", minimumVerdict(d.load, d.before));
    }
    default:
      return <DoubtText doubt={d} />;
  }
}

/** A match of several courses: it counts whole, and how to make it smaller. */
export async function WholeMatch({
  block,
  balance,
}: {
  block: ProposalBlock;
  balance: LoadedBalance;
}) {
  const t = await getTranslations("StudentBalance");
  const { note } = balance;
  if (block.originItems.length + block.destinationItems.length < 3) return null;
  if (!note)
    return (
      <p className="mt-2 text-sm text-pretty text-muted-foreground">
        {t("wholeUnknown")}
      </p>
    );
  return (
    <section
      aria-labelledby="va-entera"
      className="mt-3 flex flex-col rounded-[6px] bg-accent-soft px-4 py-3 text-sm"
    >
      <h3
        id="va-entera"
        className="font-sans text-sm font-semibold text-foreground"
      >
        {t("wholeTitle")}
      </h3>
      <p className="text-pretty wrap-break-word">
        {t("whole", {
          origin: titles(block.originItems),
          destination: titles(block.destinationItems),
          count: block.originItems.length,
        })}
      </p>
      <Quote
        label={t("readRule")}
        text={note.wholeBlock}
        url={note.sourceUrl}
        readOn={note.readOn}
      />
      <Suspense fallback={null}>
        <Split block={block} balance={balance} />
      </Suspense>
    </section>
  );
}

async function Split({
  block,
  balance,
}: {
  block: ProposalBlock;
  balance: LoadedBalance;
}) {
  const t = await getTranslations("StudentBalance");
  const split = await balance.split(block);
  if (split.kind === "minima") return null;
  if (split.kind === "sin_tema")
    return (
      <p className="text-pretty text-muted-foreground">
        {t("splitNoSubject", { courses: titles(split.courses) })}
      </p>
    );
  const { groups } = split;
  const partly = groups.flatMap((g) => g.partly);
  return (
    <>
      <p className="mt-1 text-pretty">
        {t("splitNote", { count: groups.length })}
      </p>
      <ul className="mb-2 list-disc pl-5">
        {groups.map((g) => {
          const { destination: there, origin: here } = semesterTotals(
            [{ id: block.id, ...g }],
            null,
          ).load;
          return (
            <li key={g.origin[0]?.key} className="text-pretty wrap-break-word">
              {t("splitPart", {
                origin: titles(g.origin),
                destination: titles(g.destination),
                there: there ? formatCredits(there.amount) : "?",
                here: here
                  ? t("credits", {
                      credits: formatCredits(here.amount),
                      system: here.system,
                    })
                  : "?",
              })}
            </li>
          );
        })}
      </ul>
      {partly.length > 0 ? (
        <p className="mb-2 text-pretty wrap-break-word">
          <DoubtText
            doubt={{
              code: "comun_en_parte",
              courses: partly.map((c) => c.title),
            }}
          />
        </p>
      ) : null}
      {block.status === "sin_evaluar" ? null : (
        <p className="mb-2 text-pretty">{t("splitLoses")}</p>
      )}
      <ChangeButton
        changes={[
          {
            blockId: block.id,
            into: groups.map((g) => ({
              origin: g.origin.map((c) => c.key),
              destination: g.destination.map((c) => c.key),
            })),
            evaluated: null,
          },
        ]}
        done={{
          kind: "split",
          courses: t("splitDone", { count: groups.length }),
        }}
      >
        {t("split")}
      </ChangeButton>
    </>
  );
}

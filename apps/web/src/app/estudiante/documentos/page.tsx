import { listProposalVersions } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { STUDENT_DOCUMENTS_PATH } from "../shell/navigation";
import { DocumentBrowser } from "./document-browser";
import { documentIndex } from "./documents";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentDocuments");
  return { title: t("title") };
}

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ version?: string | string[] }>;
}) {
  const actor = await requireAccess(
    "student.area.enter",
    STUDENT_DOCUMENTS_PATH,
  );
  const [result, t, { version }] = await Promise.all([
    listProposalVersions(actor),
    getTranslations("StudentDocuments"),
    searchParams,
  ]);
  if (!result.ok) throw new Error("Cannot read saved versions");
  // Resolve direct links only against the signed-in student's authorized rows.
  const unavailable =
    version !== undefined && !result.versions.some((v) => v.id === version);
  const index = documentIndex(unavailable ? [] : result.versions);
  return (
    <>
      <header className="mb-6">
        <h1 className="font-display text-[clamp(42px,5vw,60px)] leading-none font-semibold tracking-tight">
          {t("title")}
        </h1>
        <p className="mt-2 text-base text-ink-2 sm:text-[15px]">{t("intro")}</p>
      </header>
      {index.documents.length ? (
        <DocumentBrowser
          key={String(version ?? "")}
          index={index}
          initialId={typeof version === "string" ? version : undefined}
        />
      ) : (
        <section className="flex max-w-[60ch] flex-col items-start gap-3 rounded-lg border bg-surface p-6">
          <h2 className="font-display text-[26px] font-semibold">
            {t(unavailable ? "unknown" : "empty")}
          </h2>
          {!unavailable ? <p className="text-ink-2">{t("emptyHelp")}</p> : null}
          <Link
            href={
              unavailable ? STUDENT_DOCUMENTS_PATH : "/estudiante/propuestas"
            }
            className="rounded-sm py-2 text-base font-medium text-accent-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {t(unavailable ? "showAll" : "proposals")}{" "}
            <span aria-hidden="true">→</span>
          </Link>
        </section>
      )}
    </>
  );
}

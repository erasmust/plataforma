import { listProposalDrafts, listProposalVersions } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { type ReactNode, Suspense } from "react";
import { requireAccess } from "../../../lib/access";
import { STUDENT_DOCUMENTS_PATH } from "../shell/navigation";
import { DocumentBrowser } from "./document-browser";
import { documentIndex } from "./documents";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentDocuments");
  return { title: t("title") };
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="text-display font-bold">{title}</h1>
      {children ? (
        <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
          {children}
        </p>
      ) : null}
    </header>
  );
}

/** Same outline as the loaded page, so it does not jump. */
function DocumentsSkeleton() {
  const t = useTranslations("StudentDocuments");
  const block = "rounded-md bg-stone motion-safe:animate-pulse";
  return (
    <div role="status">
      <span className="sr-only">{t("loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className={`h-10 w-56 ${block}`} />
        <div className={`h-5 w-full max-w-lg ${block}`} />
        <div className={`mt-6 h-16 ${block}`} />
        <div className={`h-16 ${block}`} />
        <div className={`h-72 ${block}`} />
      </div>
    </div>
  );
}

type Params = Promise<{ version?: string | string[] }>;

async function Documents({
  actor,
  searchParams,
}: {
  actor: Parameters<typeof listProposalVersions>[0];
  searchParams: Params;
}) {
  const [result, drafts, t, { version }] = await Promise.all([
    listProposalVersions(actor),
    listProposalDrafts(actor),
    getTranslations("StudentDocuments"),
    searchParams,
  ]);
  if (!result.ok) throw new Error("Cannot read saved versions");
  // Resolve direct links only against the signed-in student's authorized rows.
  const unavailable =
    version !== undefined && !result.versions.some((v) => v.id === version);
  const index = documentIndex(
    unavailable ? [] : result.versions,
    new Set(drafts.ok ? drafts.drafts.map((d) => d.id) : []),
  );
  if (index.documents.length)
    return (
      <>
        <Heading title={t("title")}>{t("intro")}</Heading>
        <DocumentBrowser
          key={String(version ?? "")}
          index={index}
          initialId={typeof version === "string" ? version : undefined}
        />
      </>
    );
  return (
    <>
      <Heading title={t(unavailable ? "unknown" : "empty")}>
        {unavailable ? null : t("emptyHelp")}
      </Heading>
      <Link
        href={unavailable ? STUDENT_DOCUMENTS_PATH : "/estudiante/propuestas"}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-action px-5 font-semibold text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t(unavailable ? "showAll" : "proposals")}{" "}
        <span aria-hidden="true">→</span>
      </Link>
    </>
  );
}

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Params;
}) {
  // Access is decided before anything is streamed.
  const actor = await requireAccess(
    "student.area.enter",
    STUDENT_DOCUMENTS_PATH,
  );
  return (
    <Suspense fallback={<DocumentsSkeleton />}>
      <Documents actor={actor} searchParams={searchParams} />
    </Suspense>
  );
}

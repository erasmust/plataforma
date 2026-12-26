/**
 * The sidebar, drawer and command palette share the same routes (M7-04).
 */
export type StudentNavKey =
  | "home"
  | "explorer"
  | "courses"
  | "deadlines"
  | "sources"
  | "engine"
  | "proposals"
  | "documents";
export type StudentNavGroup = "mobility" | "tools";

export type StudentNavItem = {
  key: StudentNavKey;
  href: string;
  group: StudentNavGroup;
  keywords?:
    | "explorerKeywords"
    | "coursesSectionKeywords"
    | "deadlinesKeywords"
    | "sourcesKeywords"
    | "engineKeywords";
};

export const STUDENT_DOCUMENTS_PATH = "/estudiante/documentos";
export const STUDENT_DEADLINES_PATH = "/estudiante/plazos";
export const STUDENT_HOME_PATH = "/estudiante";
export const STUDENT_CONTEXT_PATH = "/estudiante/contexto";
export const STUDENT_COURSES_PATH = "/estudiante/asignaturas";

export function studentNavigation(
  degreePath?: string | null,
): readonly StudentNavItem[] {
  return [
    { key: "home", href: STUDENT_HOME_PATH, group: "mobility" },
    {
      key: "explorer",
      href: "/estudiante/comparar",
      group: "mobility",
      keywords: "explorerKeywords",
    },
    {
      key: "courses",
      href: STUDENT_COURSES_PATH,
      group: "mobility",
      keywords: "coursesSectionKeywords",
    },
    {
      key: "deadlines",
      href: STUDENT_DEADLINES_PATH,
      group: "mobility",
      keywords: "deadlinesKeywords",
    },
    {
      key: "sources",
      href: degreePath ?? "/catalogo",
      group: "mobility",
      keywords: "sourcesKeywords",
    },
    {
      key: "engine",
      href: "/estudiante/analisis",
      group: "tools",
      keywords: "engineKeywords",
    },
    { key: "proposals", href: "/estudiante/propuestas", group: "tools" },
    { key: "documents", href: STUDENT_DOCUMENTS_PATH, group: "tools" },
  ];
}

export const STUDENT_NAV_GROUPS: readonly StudentNavGroup[] = [
  "mobility",
  "tools",
];

function normalize(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/** Home is active only on its own path; other items also on their subpages. */
export function isNavItemActive(pathname: string, href: string): boolean {
  const path = normalize(pathname);
  if (href === STUDENT_HOME_PATH) return path === STUDENT_HOME_PATH;
  return path === href || path.startsWith(`${href}/`);
}

/**
 * Pages already redesigned on the canvas use the full width (the home and,
 * from M6-09, one analysis in the Motor); the others keep a reading width.
 */
export function isWideStudentPage(pathname: string): boolean {
  const path = normalize(pathname);
  return (
    path === STUDENT_HOME_PATH ||
    path === STUDENT_DEADLINES_PATH ||
    path === STUDENT_DOCUMENTS_PATH ||
    path === STUDENT_CONTEXT_PATH ||
    path === STUDENT_COURSES_PATH ||
    path === "/estudiante/comparar" ||
    /^\/estudiante\/(analisis|propuestas)\/[^/]+$/.test(path)
  );
}

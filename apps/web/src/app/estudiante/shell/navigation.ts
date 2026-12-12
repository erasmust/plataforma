/**
 * Student area navigation (M6-02). Only sections with real data are listed;
 * new ones are added here when their package in PLAN.md is done.
 */
export type StudentNavKey =
  | "home"
  | "explorer"
  | "engine"
  | "proposals"
  | "deadlines"
  | "documents";
export type StudentNavGroup = "prepare" | "process";

export type StudentNavItem = {
  key: StudentNavKey;
  href: string;
  group: StudentNavGroup;
};

export const STUDENT_DOCUMENTS_PATH = "/estudiante/documentos";
export const STUDENT_DEADLINES_PATH = "/estudiante/plazos";
export const STUDENT_HOME_PATH = "/estudiante";
export const STUDENT_CONTEXT_PATH = "/estudiante/contexto";
export const STUDENT_COURSES_PATH = "/estudiante/asignaturas";

export const STUDENT_NAV: readonly StudentNavItem[] = [
  { key: "home", href: STUDENT_HOME_PATH, group: "prepare" },
  { key: "explorer", href: "/estudiante/comparar", group: "prepare" },
  { key: "engine", href: "/estudiante/analisis", group: "prepare" },
  { key: "proposals", href: "/estudiante/propuestas", group: "process" },
  { key: "deadlines", href: STUDENT_DEADLINES_PATH, group: "process" },
  { key: "documents", href: STUDENT_DOCUMENTS_PATH, group: "process" },
];

export const STUDENT_NAV_GROUPS: readonly StudentNavGroup[] = [
  "prepare",
  "process",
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

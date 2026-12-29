import { DEFAULT_NEXT_PATH, safeNextPath } from "./safe-redirect";

/**
 * Where to come back to after signing in. The address travels in the URL of
 * `/entrar`, so it only names a known page and which of its items was open:
 * searches, filters and anything not listed here are left out.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ID = new RegExp(`^${UUID}$`, "i");
/** A course of the plan: its id or, without one, its code (`itemKey`). */
const COURSE = new RegExp(`^(${UUID}|codigo-[\\p{L}\\p{N}._/-]{1,40})$`, "iu");

/** What would replace a course: one that was evaluated, or one or two guides. */
const REPLACEMENT = new RegExp(`^${UUID}(\\+${UUID})?$`, "i");

/** A block of the analysis, or a course outside every block. */
const BLOCK = new RegExp(`^(curso-)?${UUID}$`, "i");

type Parameters = Readonly<Record<string, RegExp>>;

const PAGES: readonly (readonly [path: string, parameters?: Parameters])[] = [
  [
    "/estudiante",
    // «enlace»: a confirmation link that did not work (`failed-link.ts`).
    { destino: ID, asignatura: COURSE, enlace: /^fallido$/ },
  ],
  ["/estudiante/analisis"],
  ["/estudiante/analisis/:id", { bloque: BLOCK }],
  ["/estudiante/asignaturas"],
  ["/estudiante/comparar"],
  ["/estudiante/comparar/frente-a-frente"],
  ["/estudiante/comparar/guardados"],
  ["/estudiante/comparar/mapa"],
  ["/estudiante/contexto"],
  ["/estudiante/documentos", { version: ID }],
  ["/estudiante/fuentes"],
  ["/estudiante/fuentes/normas"],
  ["/estudiante/fuentes/tuyas"],
  ["/estudiante/plan", { destino: ID, asignatura: COURSE }],
  [
    "/estudiante/plan/imprevistos",
    { destino: ID, cae: COURSE, con: REPLACEMENT },
  ],
  ["/estudiante/plazos"],
  ["/estudiante/propuestas", { analysisId: ID }],
  ["/estudiante/propuestas/:id"],
  ["/cuenta/seguridad", { motivo: /^equipo$/ }],
  ["/catalogo"],
  ["/equipo"],
  ["/equipo/cobertura"],
  ["/equipo/coste"],
  ["/equipo/fuentes"],
  ["/equipo/instituciones"],
  ["/equipo/instituciones/centros"],
  ["/equipo/instituciones/cohortes"],
  ["/equipo/instituciones/planes"],
  ["/equipo/instituciones/titulaciones"],
  ["/equipo/instituciones/vocabulario"],
  ["/equipo/normas"],
  ["/equipo/revision"],
];

const ROUTES = PAGES.map(([path, parameters = {}]) => ({
  route: new RegExp(`^${path.replace(":id", UUID)}$`, "i"),
  parameters: Object.entries(parameters),
}));

/** `value`, a local address, reduced to what may travel; else the home. */
export function returnPath(value: unknown): string {
  const { pathname, searchParams } = new URL(
    safeNextPath(value),
    "http://localhost",
  );
  const page = ROUTES.find(({ route }) => route.test(pathname));
  if (!page) return DEFAULT_NEXT_PATH;
  const kept = new URLSearchParams();
  for (const [name, format] of page.parameters) {
    // Repeated, the pages ignore it too.
    const [only, ...more] = searchParams.getAll(name);
    if (only && !more.length && format.test(only)) kept.set(name, only);
  }
  return withQuery(pathname, kept);
}

/** Address of a sign-in step that comes back to `value` when it is done. */
export function signInHref(
  value: unknown,
  step: "/entrar" | "/entrar/verificacion" = "/entrar",
): string {
  return `${step}?siguiente=${encodeURIComponent(returnPath(value))}`;
}

/** Address of a page with its `searchParams`, for `requireAccess`. */
export function pageAddress(
  path: string,
  parameters: Record<string, string | string[] | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(parameters))
    if (typeof value === "string") query.set(name, value);
  return withQuery(path, query);
}

/** Not by its `size`, which not every supported browser has. */
function withQuery(path: string, query: URLSearchParams): string {
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

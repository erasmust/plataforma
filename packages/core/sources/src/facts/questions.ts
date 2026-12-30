/**
 * What a destination sheet has to answer. Coverage is measured against this
 * list, so a question that is not here is never missed. `ask` is the widest
 * scope where the answer usually holds: research starts there and every
 * destination below it inherits it.
 */
export const TOPICS = {
  university: "Universidad",
  cost: "Coste",
  housing: "Alojamiento",
  grant: "Beca",
  formalities: "Trámites",
  health: "Salud",
  arrival: "Llegar",
  life: "Vida",
  support: "Apoyo",
} as const;

export type Topic = keyof typeof TOPICS;
/**
 * `origin` is the home university and `home` its country. Nothing about the
 * student is taken for granted: what depends on where they come from (grant,
 * health cover, papers by nationality) lives there, for any country.
 */
export type ScopeKind =
  "eu" | "country" | "region" | "city" | "university" | "home" | "origin";

type QuestionSpec = {
  topic: Topic;
  /**
   * For the importer and the reports, which are the team's. Screens translate
   * the key.
   */
  label: string;
  ask: ScopeKind;
  /** The answer changes with the semester. */
  perSemester?: true;
  /**
   * The only scopes that answer it. What wider ones say is shown as a
   * reference and leaves the gap open: the rent of a country is of no city.
   */
  levels?: readonly ScopeKind[];
  /**
   * What our figure for a whole country is good for. Without it there is none:
   * for rent it was 24 % off, and for transport more than double.
   */
  countryEstimate?: "answer" | "reference";
};

const define = <K extends string>(questions: Record<K, QuestionSpec>) =>
  questions;

const LOCAL = ["region", "city", "university"] as const;

export const QUESTIONS = define({
  semester_dates: {
    topic: "university",
    label: "Calendario del semestre",
    ask: "university",
    perSemester: true,
  },
  nomination_deadline: {
    topic: "university",
    label: "Plazo de nominación",
    ask: "university",
    perSemester: true,
  },
  application_deadline: {
    topic: "university",
    label: "Plazo de solicitud",
    ask: "university",
    perSemester: true,
  },
  language_requirement: {
    topic: "university",
    label: "Idioma exigido",
    ask: "university",
  },
  welcome_week: {
    topic: "university",
    label: "Semana de bienvenida",
    ask: "university",
    perSemester: true,
  },
  international_office: {
    topic: "university",
    label: "Oficina internacional",
    ask: "university",
  },
  before_arrival: {
    topic: "university",
    label: "Antes de llegar y al llegar",
    ask: "university",
  },
  language_course: {
    topic: "university",
    label: "Curso de idioma",
    ask: "university",
  },
  credits: { topic: "university", label: "Créditos", ask: "country" },
  living_total: {
    topic: "cost",
    label: "Gasto mensual total",
    ask: "country",
    countryEstimate: "reference",
  },
  residence_rent: {
    topic: "cost",
    label: "Precio de la residencia",
    ask: "university",
    levels: LOCAL,
  },
  room_rent: {
    topic: "cost",
    label: "Precio de una habitación",
    ask: "city",
    levels: LOCAL,
  },
  utilities: { topic: "cost", label: "Suministros", ask: "city" },
  food: {
    topic: "cost",
    label: "Comida",
    ask: "city",
    countryEstimate: "answer",
  },
  transport: {
    topic: "cost",
    label: "Transporte",
    ask: "city",
    levels: LOCAL,
  },
  other_costs: {
    topic: "cost",
    label: "Resto de gastos",
    ask: "country",
    countryEstimate: "answer",
  },
  deposit: { topic: "cost", label: "Fianza", ask: "university" },
  one_off_fees: { topic: "cost", label: "Tasas únicas", ask: "university" },
  official_residence: {
    topic: "housing",
    label: "Residencia oficial y cómo se pide",
    ask: "university",
  },
  residence_deadline: {
    topic: "housing",
    label: "Plazo de la residencia",
    ask: "university",
    perSemester: true,
  },
  housing_alternatives: {
    topic: "housing",
    label: "Alternativas que recomienda la universidad",
    ask: "university",
  },
  rental_contract: {
    topic: "housing",
    label: "Contrato de alquiler",
    ask: "country",
  },
  scam_signs: { topic: "housing", label: "Señales de estafa", ask: "eu" },
  grant_amount: { topic: "grant", label: "Cuantía de la beca", ask: "origin" },
  grant_duration: {
    topic: "grant",
    label: "Meses que se pagan",
    ask: "origin",
  },
  grant_return: {
    topic: "grant",
    label: "Cuándo hay que devolver la beca",
    ask: "origin",
  },
  grant_payer: {
    topic: "grant",
    label: "Quién paga la beca",
    ask: "origin",
  },
  grant_payment: {
    topic: "grant",
    label: "Cuándo se paga la beca",
    ask: "origin",
  },
  grant_compatibility: {
    topic: "grant",
    label: "Compatibilidad de la beca",
    ask: "origin",
  },
  grant_requirements: {
    topic: "grant",
    label: "Requisitos de la beca",
    ask: "origin",
  },
  registration: {
    topic: "formalities",
    label: "Registro de residencia",
    ask: "country",
  },
  tax_number: {
    topic: "formalities",
    label: "Número fiscal o de identidad",
    ask: "country",
  },
  permit: {
    topic: "formalities",
    label: "Permiso o visado",
    ask: "country",
  },
  health_card: { topic: "health", label: "Tarjeta sanitaria", ask: "home" },
  health_coverage: { topic: "health", label: "Qué cubre", ask: "country" },
  emergencies: { topic: "health", label: "Emergencias", ask: "eu" },
  airport_transfer: {
    topic: "arrival",
    label: "Del aeropuerto al centro",
    ask: "city",
  },
  airports: { topic: "arrival", label: "Aeropuertos", ask: "city" },
  student_transport: {
    topic: "arrival",
    label: "Transporte de estudiante",
    ask: "city",
  },
  climate: { topic: "life", label: "Clima", ask: "city" },
  daylight: { topic: "life", label: "Horas de luz", ask: "city" },
  library: { topic: "life", label: "Biblioteca", ask: "university" },
  canteen: { topic: "life", label: "Comedor", ask: "university" },
  sport: { topic: "life", label: "Deporte", ask: "university" },
  culture: { topic: "life", label: "Cultura", ask: "university" },
  phone: { topic: "life", label: "Móvil fuera de casa", ask: "eu" },
  student_association: {
    topic: "life",
    label: "Asociación de estudiantes",
    ask: "city",
  },
  disability: { topic: "support", label: "Discapacidad", ask: "university" },
  mental_health: { topic: "support", label: "Salud mental", ask: "university" },
  equality: { topic: "support", label: "Igualdad", ask: "university" },
});

export type QuestionKey = keyof typeof QUESTIONS;
export const QUESTION_KEYS = Object.keys(QUESTIONS) as QuestionKey[];

export function questionSpec(key: QuestionKey): QuestionSpec {
  return QUESTIONS[key];
}

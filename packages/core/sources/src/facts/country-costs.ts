import {
  type Adapted,
  type Dataset,
  defaultReviewDay,
  type Fact,
  type FactBase,
  type FactFile,
  factProblems,
} from "./model.ts";
import type { QuestionKey } from "./questions.ts";

/**
 * Average spending of students by country: what is shown when nobody publishes
 * the price of a city. It derives from a survey whose licence hands itself on,
 * so all of it is written again on every import, into a file of its own.
 */
type Country = {
  iso: string;
  pais: string;
  metodo: "eurostudent" | "espana_por_indice";
  mes_eur: Record<string, number>;
  total_mes_eur: number;
  trabajo_de_campo?: string;
  partida?: {
    espana_total_mes_eur: number;
    indice_pais_2025: number;
    indice_espana_2025: number;
  };
  precios_a_nov_2026: {
    factor: number;
    total_mes_eur: number;
    mes_eur: Record<string, number>;
  };
};
export type CountryCostsResearch = {
  generado: string;
  paises: Country[];
};

/** Rent and transport are missing on purpose: see `countryEstimate`. */
const ITEMS: Record<string, { question: QuestionKey; about?: string }> = {
  comida: { question: "food" },
  movil_internet: { question: "other_costs", about: "Móvil e internet" },
  ocio: { question: "other_costs", about: "Ocio" },
  otros: { question: "other_costs", about: "Otros gastos" },
  total: { question: "living_total" },
};

/**
 * The page where EUROSTUDENT states the licence of its data. While nobody has
 * found it, `LICENSE` is only what we believe, and nothing derived from the
 * survey is stored: the command refuses it and so does `facts.test.ts`.
 */
export const SURVEY_LICENSE_PAGE: string | null = null;

const LICENSE = "CC BY-SA 4.0";
const LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";
const CHANGES = {
  es: "Sumamos lo que paga el estudiante y lo que pagan otros por él, redondeamos al euro y pasamos a euros con el cambio de la propia base. Donde la encuesta no tiene el país, ajustamos el dato de España con el índice de precios de Eurostat.",
};
const SURVEY = "eurostudent-8";
const PRICE_LEVELS = "eurostat-prc-ppp-ind-1-2025";
const INFLATION = "eurostat-prc-hicp-minr-2026-11";

function datasetsOf(readOn: string): Record<string, Dataset> {
  const eurostat = {
    publisher: "Eurostat",
    retrievedOn: readOn,
    reviewBy: defaultReviewDay(readOn),
    license: "Reutilización autorizada citando la fuente",
    licenseUrl: "https://ec.europa.eu/eurostat/help/copyright-notice",
    attribution:
      "Fuente: Eurostat. Datos modificados por Erasmust; Eurostat no responde del resultado.",
  };
  return {
    [SURVEY]: {
      name: "EUROSTUDENT 8, gastos de quienes no viven con sus padres",
      publisher: "EUROSTUDENT / DZHW",
      version: "8 (2021-2024)",
      url: "https://database.eurostudent.eu/datafiles/E8_topic_F__Students_expenses.xlsx",
      retrievedOn: readOn,
      reviewBy: defaultReviewDay(readOn),
      license: LICENSE,
      licenseUrl: LICENSE_URL,
      attribution: "Datos: EUROSTUDENT 8 / DZHW, CC BY-SA 4.0, modificados",
      changes: CHANGES,
    },
    [PRICE_LEVELS]: {
      ...eurostat,
      name: "Índice de nivel de precios (prc_ppp_ind_1)",
      version: "2025",
      url: "https://ec.europa.eu/eurostat/databrowser/view/prc_ppp_ind_1/default/table",
    },
    [INFLATION]: {
      ...eurostat,
      name: "Índice de precios de consumo armonizado (prc_hicp_minr)",
      version: "2026-11",
      url: "https://ec.europa.eu/eurostat/databrowser/view/prc_hicp_minr/default/table",
    },
  };
}

function factOf(
  country: Country,
  item: string,
  { question, about }: { question: QuestionKey; about?: string },
): Fact | null {
  const amount = (from: Country | Country["precios_a_nov_2026"]) =>
    item === "total" ? from.total_mes_eur : from.mes_eur[item];
  const euros = amount(country);
  const today = amount(country.precios_a_nov_2026);
  if (euros === undefined || today === undefined) return null;
  const { partida } = country;
  const surveyed = country.metodo === "eurostudent";
  const survey = (iso: string, raw: string) => ({
    kind: "record" as const,
    dataset: SURVEY,
    locator: `country=${iso}; group=not living with parents; item=${item}`,
    raw,
  });
  return {
    id: `${country.iso.toLowerCase()}-orientativo-${item.replaceAll("_", "-")}`,
    question,
    text: {
      es: surveyed
        ? `Orientativo de ${country.pais}: ${euros} € al mes de media entre estudiantes que no viven con sus padres.`
        : `Estimación nuestra para ${country.pais}: ${euros} € al mes, a partir del gasto en España y del nivel de precios.`,
    },
    value: { min: euros, max: euros, currency: "EUR", per: "month" },
    freshness: "outdated",
    audience: "any",
    ...(about && { about: { es: about } }),
    notes: {
      es: `Es de todo el país, no de una ciudad, y de estudiantes de allí. Con la subida general de precios hasta noviembre de 2026 serían ${today} €.`,
    },
    estimate: {
      method: {
        es: surveyed
          ? `Media de EUROSTUDENT 8 (${country.trabajo_de_campo}): lo que paga el estudiante más lo que pagan otros por él, redondeado.`
          : "Gasto en España según EUROSTUDENT 8, multiplicado por el nivel de precios del país entre el de España (Eurostat, 2025). El error mediano, probado en 22 países, fue del 11,5 % en el total y mayor en cada partida.",
      },
      year: surveyed
        ? Number(/\d{4}/.exec(country.trabajo_de_campo ?? "")?.[0])
        : 2025,
    },
    evidence: [
      surveyed || !partida
        ? survey(country.iso, `${euros} EUR al mes, ya sumado y redondeado`)
        : survey(
            "ES",
            `${partida.espana_total_mes_eur} EUR al mes en total, ya sumado y redondeado`,
          ),
      ...(partida
        ? [
            {
              kind: "record" as const,
              dataset: PRICE_LEVELS,
              locator: `geo=${country.iso},ES; ppp_cat18=A01; time=2025`,
              raw: `${country.iso} ${partida.indice_pais_2025}; ES ${partida.indice_espana_2025}`,
            },
          ]
        : []),
      {
        kind: "record",
        dataset: INFLATION,
        locator: `geo=${surveyed ? country.iso : "ES"}; TOTAL; hasta 2026-11`,
        raw: `factor ${country.precios_a_nov_2026.factor}`,
      },
    ],
  };
}

export const isCountryCosts = (input: unknown): input is CountryCostsResearch =>
  Array.isArray((input as Partial<CountryCostsResearch> | null)?.paises);

export function importCountryCosts(
  input: CountryCostsResearch,
  base: FactBase,
  today: string,
): {
  base: FactBase;
  added: number;
  refused: { id: string; problems: string[] }[];
} {
  const datasets = { ...base.datasets, ...datasetsOf(input.generado) };
  const refused: { id: string; problems: string[] }[] = [];
  const files: FactFile[] = [];
  let added = 0;
  for (const country of input.paises) {
    const scope = `country:${country.iso}`;
    if (!Object.hasOwn(base.places, scope)) {
      refused.push({ id: scope, problems: ["no está en places.json"] });
      continue;
    }
    const facts: Fact[] = [];
    for (const [item, target] of Object.entries(ITEMS)) {
      const fact = factOf(country, item, target);
      const problems = fact
        ? factProblems(fact, scope, datasets, today)
        : ["no tiene la cifra"];
      if (fact && !problems.length) facts.push(fact);
      else refused.push({ id: `${scope} · ${item}`, problems });
    }
    added += facts.length;
    files.push({ scope, facts, unchecked: [] });
  }
  const adapted: Adapted = {
    license: LICENSE,
    licenseUrl: LICENSE_URL,
    attribution: "Datos: EUROSTUDENT 8 / DZHW, CC BY-SA 4.0, modificados",
    changes: CHANGES,
    files,
  };
  return {
    base: {
      ...base,
      datasets,
      adapted: [
        ...base.adapted.filter(({ license }) => license !== LICENSE),
        adapted,
      ],
    },
    added,
    refused,
  };
}

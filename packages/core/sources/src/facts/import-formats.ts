import type { FactBase } from "./model.ts";
import { scopeChain, scopeOfSite } from "./sheet.ts";

/**
 * Two researches came with their own shape: prices by city (`ciudades`) and
 * student housing (`destinos`). Both become files of the common format, one
 * per scope, and go through the same check as any other. Their names are not
 * ours: when one is not a city of places.json, whoever imports says who it is,
 * `{ agh: "university:agh.edu.pl" }`.
 */
type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = (value: unknown): Raw[] =>
  (Array.isArray(value) ? value : [value]).filter(isRaw);
const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export class ImportFormatError extends Error {
  override name = "ImportFormatError";
}

class Files {
  private readonly files = new Map<string, { datos: Raw[]; huecos: Raw[] }>();
  /** The university of `key` and the wider scopes it hangs from. */
  private readonly chains = new Map<string, string[]>();
  private readonly base: FactBase;
  private readonly as: Record<string, string>;

  constructor(base: FactBase, as: Record<string, string>) {
    this.base = base;
    this.as = as;
  }

  /** Where to put an item of `key`; null when it could be of several. */
  at(key: string, kind: string, url?: unknown) {
    let chain = this.chains.get(key);
    if (!chain) {
      chain = scopeChain(this.base, this.as[key] ?? `city:${key}`);
      if (!chain.length)
        throw new ImportFormatError(
          `Di de quién habla «${key}»: --as ${key}=<ámbito de places.json>`,
        );
      this.chains.set(key, chain);
    }
    const scope =
      chain.find((id) => id.startsWith(`${kind}:`)) ??
      (kind === "university" ? this.universityOf(chain, text(url)) : null);
    if (!scope) return null;
    const file = this.files.get(scope) ?? { datos: [], huecos: [] };
    this.files.set(scope, file);
    return file;
  }

  /**
   * Only the one whose own page says it. That a city has a single one here is
   * no proof: the price may be of another that nobody has added yet.
   */
  private universityOf(chain: string[], url: string): string | null {
    const own = scopeOfSite(this.base, "university", url);
    return own && this.base.places[own]?.parent === chain.at(-1) ? own : null;
  }

  all(): Raw[] {
    return [...this.files].map(([ambito, { datos, huecos }]) => ({
      ambito,
      datos,
      sin_comprobar: huecos,
    }));
  }
}

const COST_ITEMS: Record<string, { clave: string; sobre?: string }> = {
  residencia: { clave: "residence_rent" },
  electricidad_residencia: {
    clave: "utilities",
    sobre: "Luz de la residencia",
  },
  habitacion: { clave: "room_rent" },
  suministros_piso: { clave: "utilities", sobre: "Piso entero" },
  comida: { clave: "food" },
  transporte: { clave: "transport" },
  movil: { clave: "other_costs", sobre: "Móvil e internet" },
  ocio: { clave: "other_costs", sobre: "Ocio" },
  otros: { clave: "other_costs", sobre: "Otros gastos" },
  seguro: { clave: "other_costs", sobre: "Seguro" },
  fianza_privado: { clave: "deposit", sobre: "Alquiler privado" },
  fianza_residencia: { clave: "deposit", sobre: "Residencia" },
  tasa_llegada: { clave: "one_off_fees" },
  total_mes: { clave: "living_total" },
};
const COST_SCOPES: Record<string, string> = {
  universidad: "university",
  ciudad: "city",
  pais: "country",
};
const PER: Record<string, string> = {
  mes: "al mes",
  semestre: "por semestre",
  una_vez: "en un solo pago",
};

const number = new Intl.NumberFormat("es-ES", { useGrouping: "always" });

/** The research gives figures without a sentence: this one adds nothing. */
function costText(item: Raw): string {
  const [min, max] = [Number(item.min), item.max];
  const unit = `${text(item.moneda)} ${PER[text(item.periodo)] ?? text(item.periodo)}`;
  const amount =
    typeof max !== "number"
      ? `Desde ${number.format(min)}`
      : max === min
        ? number.format(min)
        : `De ${number.format(min)} a ${number.format(max)}`;
  return `${amount} ${unit}. ${text(item.lugar)}.`;
}

function readCosts(cities: Raw[], files: Files): Raw[] {
  const left: Raw[] = [];
  for (const city of cities) {
    const key = text(city.id);
    for (const [i, item] of listOf(city.partidas).entries()) {
      const partida = text(item.partida);
      const target = COST_ITEMS[partida];
      const kind = COST_SCOPES[text(item.ambito)];
      const id = `${key}-${partida.replaceAll("_", "-")}-${i + 1}`;
      if (!target || !kind) {
        left.push({
          id,
          motivo:
            text(item.ambito) === "otra_ciudad"
              ? "habla de otra ciudad: va en la ficha de esa ciudad"
              : `partida o ámbito desconocido «${partida}», «${text(item.ambito)}»`,
        });
        continue;
      }
      const place = text(item.lugar);
      const file = files.at(key, kind, item.url);
      if (!file) {
        left.push({
          id,
          motivo: "no se sabe de qué universidad de la ciudad es",
        });
        continue;
      }
      file.datos.push({
        id,
        tema: "coste",
        pregunta: target.clave,
        texto: costText(item),
        valor: {
          min: item.min,
          max: item.max,
          moneda: item.moneda === "mensualidades" ? null : item.moneda,
          periodo:
            item.moneda === "mensualidades" ? "mensualidades" : item.periodo,
        },
        cita: item.cita,
        idioma: item.idioma ?? languageOf(item),
        url: item.url,
        titulo: item.titulo,
        consultado: item.consultado,
        vigencia: item.vigencia,
        // Another fare for some people is not a contradiction of the main one.
        sobre:
          target.sobre ?? (item.papel === "alternativa" ? place : undefined),
        notas: [
          text(item.nota),
          text(item.vigencia) && `Según la fuente: ${text(item.vigencia)}.`,
          item.tipo === "orientacion" && "Cifra orientativa de la fuente.",
        ]
          .filter(Boolean)
          .join(" "),
      });
    }
    for (const gap of listOf(city.falta)) {
      const target = COST_ITEMS[text(gap.partida)];
      if (!target) continue;
      (
        files.at(key, COST_SCOPES[text(gap.ambito)] ?? "city") ??
        files.at(key, "city")
      )?.huecos.push({
        tema: "coste",
        clave: target.clave,
        pregunta: target.sobre ?? text(gap.partida),
        donde_se_miro: gap.motivo,
      });
    }
  }
  return left;
}

/** Neither research says the language of its quotes: told by common words. */
function languageOf(item: Raw): string | undefined {
  const quotes = [item.cita, item.mas_citas].flat().map(text).join(" ");
  const words = ` ${quotes.toLowerCase().replace(/[^\p{L}]+/gu, " ")} `;
  const score = (list: string) =>
    list.split(" ").filter((word) => words.includes(` ${word} `)).length;
  const [best] = [
    [
      "en",
      "the of to and for is are in be with your per you will at from or period semester price room housing food transport other expenses available date",
    ],
    ["no", "og er på av til det ikke som du kan den med mat drikke"],
    ["pl", "w na do się jest nie za dla z oraz i lub przez pokój"],
  ]
    .map(([lang = "", list = ""]) => ({ lang, points: score(list) }))
    .sort((a, b) => b.points - a.points);
  return best?.points ? best.lang : undefined;
}

const HOUSING_PARTS: Record<string, { clave: string; sobre: string }> = {
  gestor: { clave: "official_residence", sobre: "Quién la lleva" },
  enlace_solicitud: { clave: "official_residence", sobre: "Dónde se pide" },
  quien_puede: { clave: "official_residence", sobre: "Quién puede pedirla" },
  pasos: { clave: "official_residence", sobre: "Pasos" },
  documentos: { clave: "official_residence", sobre: "Documentos" },
  garantia: { clave: "official_residence", sobre: "Garantía de plaza" },
  pago: { clave: "official_residence", sobre: "Pago" },
  duracion: { clave: "official_residence", sobre: "Duración" },
  cancelacion: { clave: "official_residence", sobre: "Cancelación" },
  fianza: { clave: "official_residence", sobre: "Fianza" },
  precios: { clave: "official_residence", sobre: "Precio" },
  plazos: { clave: "residence_deadline", sobre: "Plazos" },
  si_te_la_deniegan: {
    clave: "housing_alternatives",
    sobre: "Si no te la dan",
  },
  mercado_privado: { clave: "housing_alternatives", sobre: "Alquiler privado" },
  temporal: { clave: "housing_alternatives", sobre: "Los primeros días" },
};

function readHousing(input: Raw, files: Files): void {
  const destinations = isRaw(input.destinos) ? input.destinos : {};
  const gaps = isRaw(input.sin_comprobar) ? input.sin_comprobar : {};
  for (const [key, destination] of Object.entries(destinations)) {
    if (!isRaw(destination)) continue;
    const { residencia, ...rest } = destination;
    const parts = { ...(isRaw(residencia) ? residencia : {}), ...rest };
    const file = files.at(key, "university");
    if (!file)
      throw new ImportFormatError(
        `Di de qué universidad habla «${key}»: --as ${key}=university:<dominio>`,
      );
    for (const [part, { clave, sobre }] of Object.entries(HOUSING_PARTS))
      for (const [i, item] of listOf(parts[part]).entries()) {
        const semester = text(item.semestre).toLowerCase();
        file.datos.push({
          id: `${key}-${part.replaceAll("_", "-")}-${i + 1}`,
          tema: "alojamiento",
          pregunta: clave,
          texto: item.valor,
          cita: [
            item.cita,
            ...(Array.isArray(item.mas_citas) ? item.mas_citas : []),
          ],
          idioma: item.idioma_cita ?? languageOf(item),
          url: item.url,
          titulo: item.titulo,
          consultado: item.consultado,
          vigencia: item.curso,
          semestre: semester.startsWith("oto")
            ? "S1"
            : semester.startsWith("prim")
              ? "S2"
              : undefined,
          sobre,
          notas: [
            text(item.curso) && `Según la fuente: ${text(item.curso)}.`,
            text(item.enlace) && `Enlace: ${text(item.enlace)}`,
          ]
            .filter(Boolean)
            .join(" "),
        });
      }
    for (const asked of Array.isArray(gaps[key]) ? gaps[key] : [])
      file.huecos.push({
        tema: "alojamiento",
        clave: "official_residence",
        pregunta: asked,
        donde_se_miro: `Páginas de la residencia, leídas el ${text(input.consultado)}`,
      });
  }
}

/** Files of the common format, and what has no place in a sheet. */
export function researchFiles(
  input: unknown,
  base: FactBase,
  as: Record<string, string> = {},
): { files: unknown[]; left: Raw[] } {
  if (!isRaw(input)) return { files: [input], left: [] };
  const files = new Files(base, as);
  if (Array.isArray(input.ciudades)) {
    const left = readCosts(listOf(input.ciudades), files);
    return { files: files.all(), left };
  }
  if (isRaw(input.destinos)) {
    readHousing(input, files);
    const left = listOf(input.portales ?? []).map((portal) => ({
      id: text(portal.id),
      motivo: "es un portal de alquiler y no un dato del destino",
    }));
    return { files: files.all(), left };
  }
  return { files: [input], left: [] };
}

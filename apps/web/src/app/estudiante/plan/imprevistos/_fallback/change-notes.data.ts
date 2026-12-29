import type { ChangeNote } from "./change-notes";

/**
 * What a public source says about changing an agreement, with its literal
 * quote, its scope and the day it was read. Data, not rules: nothing here is
 * applied to a student outside the scope of its source, and the rest is told
 * that it cannot be checked.
 */
export const CHANGE_NOTES: readonly ChangeNote[] = [
  {
    id: "comision_tablas",
    topic: "acuerdo",
    scope: { programme: "erasmus_ka131" },
    quote:
      "All changes should be indicated in Tables A2, B2 and when applicable C2, or in tables E2 or D2. Original Tables A, B, C, D and E should not be modified.",
    sourceUrl:
      "https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements/studies-agreement-guidelines-ka131",
    readOn: "2026-12-29",
  },
  {
    id: "comision_plazo",
    topic: "plazo",
    scope: { programme: "erasmus_ka131" },
    quote:
      "Any party can signal the need for changes to the study programme and the student can initiate the changes within five weeks after the start of each semester.",
    sourceUrl:
      "https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements/studies-agreement-guidelines-ka131",
    readOn: "2026-12-29",
  },
  {
    id: "comision_firma",
    topic: "plazo",
    scope: { programme: "erasmus_ka131" },
    quote:
      "These changes should be agreed by all parties as soon as possible, within two-weeks following the request.",
    sourceUrl:
      "https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements/studies-agreement-guidelines-ka131",
    readOn: "2026-12-29",
  },
  {
    id: "uam_escrito",
    topic: "acuerdo",
    scope: { erasmusCode: "E MADRID04" },
    quote:
      "los posibles cambios tendrán que ser comunicados por escrito y sometidos a aprobación del tutor/coordinador en el plazo establecido por la UAM.",
    sourceUrl: "https://uam.es/uam/internacional/normativa-movilidad-saliente",
    readOn: "2026-12-29",
  },
  {
    id: "uam_matricula",
    topic: "matricula",
    scope: { erasmusCode: "E MADRID04" },
    quote:
      "No se aceptarán cambios de matrícula que no obedezcan a la modificación del Acuerdo de Estudios autorizada por el coordinador/tutor dentro del plazo que se establezca por los Centros gestores de la movilidad.",
    sourceUrl: "https://uam.es/uam/internacional/normativa-movilidad-saliente",
    readOn: "2026-12-29",
  },
  {
    id: "uam_eps_primero",
    topic: "plazo",
    scope: {
      erasmusCode: "E MADRID04",
      centre: "Escuela Politécnica Superior",
      academicYear: "2026-27",
      periods: ["S1", "anual"],
    },
    window: { from: "2026-09-01", until: "2026-10-30" },
    quote: "Del 1 de septiembre al 30 de Octubre de 2026 (anual y 1º semestre)",
    sourceUrl:
      "https://uam.es/eps/media/doc/1607037320210/ppt-ori-movilidad-2026-27.pdf",
    readOn: "2026-12-29",
  },
  {
    id: "uam_eps_segundo",
    topic: "plazo",
    scope: {
      erasmusCode: "E MADRID04",
      centre: "Escuela Politécnica Superior",
      academicYear: "2026-27",
      periods: ["S2", "anual"],
    },
    window: { from: "2027-02-01", until: "2027-03-31" },
    quote: "Del 1 de febrero 2027 al 31 de marzo 2027 (anual y 2º semestre)",
    sourceUrl:
      "https://uam.es/eps/media/doc/1607037320210/ppt-ori-movilidad-2026-27.pdf",
    readOn: "2026-12-29",
  },
];

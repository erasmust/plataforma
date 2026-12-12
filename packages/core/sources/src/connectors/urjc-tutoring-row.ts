import type { StructuredTextItem } from "unpdf";

type PageLine = { text: string; x: number; y: number };

// Two three-line rows follow the role, including any interleaved labels.
export const TUTORING_TAIL_LINES = 6;

// Check complete cells, independently of soft wraps. No free-text slot can
// stand for a person, a title or a list of names.
function tutoring(label: string, lead: string) {
  return (
    /^(?:Tutorías|Sesiones) (?:académicas|grupales|individuales)$/u.test(
      label,
    ) &&
    /^Se (?:supervisará|evaluará|revisará) (?:el (?:trabajo|proyecto)|la práctica)(?: de forma (?:continua|individual|periódica))? (?:mediante|con|en forma de|a través de)$/u.test(
      lead,
    )
  );
}

function materials(label: string, description: string) {
  const [task, purpose, ...extra] = description.split(" para ");
  if (!task || !purpose || extra.length) return false;
  const subject =
    /^Se (?:ofrecerá|propondrá|facilitará) (?:un (?:conjunto|bloque)|una (?:serie|lista)) de (lecturas|ejercicios|actividades)$/u.exec(
      task,
    )?.[1];
  return (
    subject === label.toLowerCase() &&
    /^[A-Z][a-z]+$/u.test(label) &&
    /^(?:repasar|ampliar|complementar) los (?:contenidos|temas|conceptos) (?:tratados|vistos|estudiados) en (?:la (?:asignatura|materia)|el curso)$/u.test(
      purpose,
    )
  );
}

function workshops(label: string, description: string) {
  const [activity, audience, ...extra] = description.split(" con ");
  return (
    !!activity &&
    !!audience &&
    !extra.length &&
    /^(?:Actividades (?:prácticas|complementarias)|Otras actividades)$/u.test(
      label,
    ) &&
    /^Se (?:plantea|pretende|propone) (?:organizar|realizar|impartir) (?:seminarios|talleres)(?: prácticos| complementarios)?$/u.test(
      activity,
    ) &&
    /^(?:docentes|profesionales|especialistas) externos (?:o )?sobre (?:temas|temáticas) de interés para (?:la (?:asignatura|materia)|el curso)$/u.test(
      audience,
    )
  );
}

/**
 * The caller checks the section and any pending name before using this proof.
 * Only the verified signature pair may be absent from the non-empty page items.
 * A two-line cell has its label between its lines. In a three-line cell the
 * label and the middle line share a baseline and the parser merges them.
 */
export function isTutoringRowEnd(
  lines: readonly PageLine[],
  index: number,
  items: readonly StructuredTextItem[],
): boolean {
  const first = lines[index - 2];
  const role = lines[index];
  const last = lines[index + TUTORING_TAIL_LINES];
  if (
    !Number.isSafeInteger(index) ||
    !first ||
    role?.text !== "tutoría" ||
    !last
  )
    return false;
  const step = first.y - role.y;
  if (
    !Number.isFinite(step) ||
    step <= 0 ||
    items.some((item) => !Number.isFinite(item.y))
  )
    return false;

  // Include a guard band on each side so fragments on the same baseline
  // cannot disappear just above or below the reconstructed line.
  const region = items.filter(
    (item) => item.y >= last.y - step / 3 && item.y <= first.y + step / 3,
  );
  if (region.length !== 10) return false;
  region.sort((a, b) => b.y - a.y || a.x - b.x);
  const [
    lead,
    title,
    end,
    start,
    subject,
    finish,
    opening,
    activity,
    middle,
    closing,
  ] = region;
  if (
    !lead ||
    !title ||
    !end ||
    !start ||
    !subject ||
    !finish ||
    !opening ||
    !activity ||
    !middle ||
    !closing
  )
    return false;

  const gap = lead.x - title.x;
  if (
    !Number.isFinite(gap) ||
    gap <= 0 ||
    !region.every(
      (item) =>
        item.dir === "ltr" &&
        item.height >= item.fontSize / 2 &&
        item.x >= 0 &&
        item.y >= 0 &&
        item.height <= step &&
        item.fontSize > 0 &&
        item.fontSize <= step &&
        item.fontSize * 2.5 >= step &&
        item.width > 0 &&
        item.width < gap &&
        item.width >= item.str.length * item.fontSize * 0.15 &&
        item.width <= item.str.length * item.fontSize * 1.25,
    )
  )
    return false;

  // Compare to pre-scrub items so a dropped prefix or suffix cannot complete a cell.
  const reconstructed = [
    lead,
    title,
    end,
    start,
    subject,
    finish,
    opening,
    activity,
    closing,
  ];
  if (
    !reconstructed.every((item, i) => {
      const line = lines[index - 2 + i];
      const text =
        item === activity ? `${activity.str} ${middle.str}` : item.str;
      return line?.x === item.x && line.y === item.y && line.text === text;
    })
  )
    return false;

  const near = (a: number, b: number) => Math.abs(a - b) <= step / 20;
  const aligned =
    [title, subject, activity].every(
      (item) =>
        near(item.x, title.x) && item.x + item.width + item.fontSize < lead.x,
    ) &&
    [lead, end, start, finish, opening, middle, closing].every((item) =>
      near(item.x, lead.x),
    );
  if (
    !aligned ||
    !near(lead.y - title.y, step / 2) ||
    !near(title.y - end.y, step / 2) ||
    !near(start.y - subject.y, step / 2) ||
    !near(subject.y - finish.y, step / 2) ||
    activity.y !== middle.y ||
    !near(opening.y - middle.y, step) ||
    !near(middle.y - closing.y, step)
  )
    return false;
  const rowGap = end.y - start.y;
  if (rowGap < step || rowGap > step * 3 || !near(finish.y - opening.y, rowGap))
    return false;
  if (!tutoring(title.str, lead.str)) return false;
  const second = [start.str, finish.str].join(" ");
  const third = [opening.str, middle.str, closing.str].join(" ");
  return (
    (materials(subject.str, second) && workshops(activity.str, third)) ||
    (workshops(subject.str, second) && materials(activity.str, third))
  );
}

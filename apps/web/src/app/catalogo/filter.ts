import { normalizeSearchText } from "../estudiante/asignaturas/courses-model";

/** Every word of the query must appear, in any order, ignoring accents and case. */
export function filterByText<T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => string,
): T[] {
  const words = normalizeSearchText(query).split(" ").filter(Boolean);
  return items.filter((item) => {
    const text = normalizeSearchText(textOf(item));
    return words.every((word) => text.includes(word));
  });
}

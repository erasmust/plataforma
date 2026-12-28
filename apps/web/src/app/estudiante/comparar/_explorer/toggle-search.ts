/**
 * The query after adding a value to a list of the address or taking it out.
 */
export function toggledSearch({
  asked,
  current,
  href,
  param,
  value,
  max = Number.POSITIVE_INFINITY,
  closes = false,
}: {
  /** The last query asked for that is not on screen yet. */
  asked: string | undefined;
  /** The query on screen. */
  current: string;
  /** What the server drew for this same change, from the query on screen. */
  href: string;
  param: string;
  value: string;
  max?: number;
  /** The destination in detail may leave the table with this change. */
  closes?: boolean;
}): string {
  const params = new URLSearchParams(asked ?? current);
  const listOf = (search: URLSearchParams) =>
    (search.get(param) ?? "").split(",").filter(Boolean);
  // The address may name what is no longer there; the server's list does not.
  const drawn = listOf(new URLSearchParams(href.split("?")[1]));
  let next: string[];
  if (asked === undefined) next = drawn;
  else {
    const gone = listOf(new URLSearchParams(current)).filter(
      (other) => other !== value && !drawn.includes(other),
    );
    const values = listOf(params).filter((other) => !gone.includes(other));
    next = values.includes(value)
      ? values.filter((other) => other !== value)
      : [...values, value].slice(0, max);
  }
  if (next.length) params.set(param, next.join(","));
  else params.delete(param);
  if (closes) params.delete("destino");
  return params.toString();
}

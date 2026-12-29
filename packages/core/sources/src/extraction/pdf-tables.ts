import {
  type getDocumentProxy,
  getResolvedPDFJS,
  type StructuredTextItem,
} from "unpdf";

type PdfPage = Awaited<
  ReturnType<Awaited<ReturnType<typeof getDocumentProxy>>["getPage"]>
>;

export type PdfCell = {
  left: number;
  bottom: number;
  right: number;
  top: number;
};

const MAX_CELLS = 500;
const MAX_OPERATIONS = 50_000;
const EDGE = 1;
const MIN_SIDE = 5;

type Matrix = [number, number, number, number, number, number];

/**
 * The rectangles that a page outlines, in page coordinates. Only a closed,
 * upright path of four corners counts. Everything else is ignored.
 */
export async function readPdfCells(page: PdfPage): Promise<PdfCell[]> {
  const { OPS } = await getResolvedPDFJS();
  const { fnArray, argsArray } = await page.getOperatorList();
  if (fnArray.length > MAX_OPERATIONS) return [];
  const cells = new Map<string, PdfCell>();
  const stack: Matrix[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [index, operation] of fnArray.entries()) {
    const args = argsArray[index];
    if (operation === OPS.save) stack.push(matrix);
    else if (
      operation === OPS.restore ||
      operation === OPS.paintFormXObjectEnd
    ) {
      matrix = stack.pop() ?? matrix;
    } else if (operation === OPS.transform) {
      matrix = multiply(matrix, args as Matrix);
    } else if (operation === OPS.paintFormXObjectBegin) {
      // A signed guide wraps the whole page in a form.
      stack.push(matrix);
      const [own] = args as [Matrix | null];
      if (own) matrix = multiply(matrix, own);
    } else if (operation === OPS.constructPath) {
      const [paint, [path]] = args as [number, [ArrayLike<number> | null]];
      if (paint !== OPS.stroke && paint !== OPS.closeStroke) continue;
      const cell = path && rectangle(Array.from(path), matrix);
      if (!cell) continue;
      const key = Object.values(cell).map(Math.round).join();
      cells.set(key, cell);
      if (cells.size > MAX_CELLS) return [];
    }
  }
  return [...cells.values()];
}

function multiply(
  [A, B, C, D, E, F]: Matrix,
  [a, b, c, d, e, f]: Matrix,
): Matrix {
  return [
    A * a + C * b,
    B * a + D * b,
    A * c + C * d,
    B * c + D * d,
    A * e + C * f + E,
    B * e + D * f + F,
  ];
}

function rectangle(path: number[], matrix: Matrix): PdfCell | null {
  // Move, three lines and close: 0 x y 1 x y 1 x y 1 x y 4.
  if (path.length !== 13 || path[12] !== 4 || path[0] !== 0) return null;
  const [a, b, c, d, e, f] = matrix;
  if (b !== 0 || c !== 0) return null;
  const corners = [0, 3, 6, 9].map((at) => {
    const x = path[at + 1] ?? Number.NaN;
    const y = path[at + 2] ?? Number.NaN;
    return { x: a * x + e, y: d * y + f };
  });
  if ([3, 6, 9].some((at) => path[at] !== 1)) return null;
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  const cell = {
    left: Math.min(...xs),
    bottom: Math.min(...ys),
    right: Math.max(...xs),
    top: Math.max(...ys),
  };
  const near = (value: number, edge: number) => Math.abs(value - edge) < 0.01;
  const upright = corners.every(
    ({ x, y }, index) =>
      (near(x, cell.left) || near(x, cell.right)) &&
      (near(y, cell.bottom) || near(y, cell.top)) &&
      // Consecutive corners share exactly one side.
      near(x, xs[(index + 1) % 4] ?? 0) !== near(y, ys[(index + 1) % 4] ?? 0),
  );
  return upright &&
    cell.right - cell.left > MIN_SIDE &&
    cell.top - cell.bottom > MIN_SIDE
    ? cell
    : null;
}

/**
 * The text of a drawn table, cell by cell: rows from top to bottom and columns
 * from left to right. Returns null unless every item belongs to one cell.
 */
export function tableCellItems(
  cells: readonly PdfCell[],
  items: readonly StructuredTextItem[],
  region: { top: number; bottom: number },
): { items: StructuredTextItem[][]; top: number; bottom: number } | null {
  // The baselines of the headings leave their own frames outside.
  const inside = cells.filter(
    ({ top, bottom }) => top <= region.top && bottom >= region.bottom,
  );
  const contains = (outer: PdfCell, inner: PdfCell) =>
    outer !== inner &&
    outer.left <= inner.left + EDGE &&
    outer.right >= inner.right - EDGE &&
    outer.top >= inner.top - EDGE &&
    outer.bottom <= inner.bottom + EDGE;
  const leaves = inside.filter(
    (cell) => !inside.some((other) => contains(cell, other)),
  );
  // A cell can start halfway down another one only if that one is a group on
  // its left, shared by several rows. Any other layout does not say which
  // description belongs to which topic.
  const crosses = (cell: PdfCell, other: PdfCell) =>
    other.top - cell.top >= MIN_SIDE &&
    other.bottom < cell.top - EDGE &&
    (other.left > cell.left ||
      !leaves.some(
        (first) =>
          Math.abs(first.left - cell.left) <= EDGE &&
          Math.abs(first.top - other.top) < MIN_SIDE,
      ));
  // One column is ordinary text inside a frame.
  if (new Set(leaves.map(({ left }) => Math.round(left))).size < 2) return null;
  const overlap = (a: PdfCell, b: PdfCell) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > EDGE &&
    Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom) > EDGE;
  if (leaves.some((a, i) => leaves.slice(i + 1).some((b) => overlap(a, b))))
    return null;
  if (leaves.some((cell) => leaves.some((other) => crosses(cell, other))))
    return null;
  const top = Math.max(...leaves.map((cell) => cell.top));
  const bottom = Math.min(...leaves.map((cell) => cell.bottom));
  const grouped = new Map<PdfCell, StructuredTextItem[]>();
  for (const item of items) {
    if (!item.str.trim() || item.y > top || item.y < bottom) continue;
    const holds = (c: PdfCell, margin: number) =>
      item.x >= c.left - EDGE &&
      item.x + item.width <= c.right + EDGE &&
      item.y >= c.bottom - margin &&
      item.y <= c.top + margin;
    // Near a border two rows accept it: the one that really holds it wins.
    const cell =
      leaves.find((c) => holds(c, 0)) ?? leaves.find((c) => holds(c, EDGE));
    if (!cell) return null;
    const group = grouped.get(cell);
    if (group) group.push(item);
    else grouped.set(cell, [item]);
  }
  // The tops of one row can differ slightly. No cell is that short. An empty
  // cell says nothing about the row of the others.
  const rows: PdfCell[][] = [];
  for (const cell of [...grouped.keys()].sort((a, b) => b.top - a.top)) {
    const row = rows.at(-1);
    const first = row?.[0];
    const last = row?.at(-1);
    if (!row || !first || !last || last.top - cell.top >= MIN_SIDE)
      rows.push([cell]);
    // Close to the last one but not to the first: the row is not clear.
    else if (first.top - cell.top >= MIN_SIDE) return null;
    else row.push(cell);
  }
  const ordered = rows.flatMap((row) => row.sort((a, b) => a.left - b.left));
  return { items: ordered.map((cell) => grouped.get(cell) ?? []), top, bottom };
}

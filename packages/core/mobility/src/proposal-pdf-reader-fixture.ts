import { inflateSync } from "node:zlib";
import { create, type Font } from "fontkit";

/**
 * Reads a PDF as a viewer does, for the tests: the text comes from what the
 * document declares, and the outline of each letter from the font inside it.
 */
export type DrawnLine = {
  text: string;
  size: number;
  font: string;
  /** Outline on the page, in points: left, right, and from the top. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Letters that the font inside the document does not draw. */
  missing: number;
};

export type DrawnPage = { lines: DrawnLine[]; rules: [number, number][] };

const HEIGHT = 842;

export function readPdf(bytes: Uint8Array): DrawnPage[] {
  const file = Buffer.from(bytes);
  const latin1 = file.toString("latin1");
  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(latin1)?.[1]);
  const offsets = [...latin1.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)];
  const objects = new Map(
    offsets.map(([, offset], i) => {
      const at = Number(offset);
      const [header = ""] = latin1.slice(at, at + 12).match(/^\d+ 0 obj/) ?? [];
      if (header !== `${i + 1} 0 obj`) throw new Error("Wrong offset");
      const start = latin1.indexOf("stream\n", at) + 7;
      const end = latin1.indexOf("endobj", at);
      const body = latin1.slice(at, start > 6 ? Math.min(start, end) : end);
      const length = Number(/\/Length (\d+)/.exec(body)?.[1]);
      const raw = file.subarray(start, start + length);
      const stream = () =>
        body.includes("/FlateDecode") ? inflateSync(raw) : raw;
      return [i + 1, { body, stream }];
    }),
  );
  const get = (id: string | undefined) => {
    const object = objects.get(Number(id));
    if (!object) throw new Error(`No object ${id}`);
    return object;
  };
  const ref = (body: string, key: string) =>
    get(new RegExp(`/${key} \\[?(\\d+) 0 R`).exec(body)?.[1]);

  type Embedded = {
    name: string;
    font: Font;
    scale: number;
    letters: Map<number, string>;
    widths: number[];
  };
  const embedded = new Map<string, Embedded>();
  const openFont = (id: string): Embedded => {
    let known = embedded.get(id);
    if (!known) {
      const { body } = get(id);
      const descendant = ref(body, "DescendantFonts").body;
      const font = create(
        ref(ref(descendant, "FontDescriptor").body, "FontFile2").stream(),
      ) as Font;
      const letters = new Map<number, string>();
      const cmap = ref(body, "ToUnicode").stream().toString("latin1");
      for (const [, first = "", list = ""] of cmap.matchAll(
        /<(\w+)> <\w+> \[([^\]]*)\]/g,
      ))
        list.match(/<[\w ]*>/g)?.forEach((code, i) => {
          letters.set(
            Number.parseInt(first, 16) + i,
            Buffer.from(code.replace(/\W/g, ""), "hex")
              .swap16()
              .toString("utf16le"),
          );
        });
      known = {
        name: /\/BaseFont \/\w+\+([\w-]+)/.exec(body)?.[1] ?? "",
        font,
        scale: 1000 / font.unitsPerEm,
        letters,
        widths: (/\/W \[0 \[([^\]]*)\]/.exec(descendant)?.[1] ?? "")
          .split(/\s+/)
          .map(Number),
      };
      embedded.set(id, known);
    }
    return known;
  };

  const pages = ref(get(/\/Root (\d+)/.exec(latin1)?.[1]).body, "Pages").body;
  const kids = /\/Kids \[([^\]]*)\]/.exec(pages)?.[1] ?? "";
  return [...kids.matchAll(/(\d+) 0 R/g)].map(([, id]) => {
    const { body } = get(id);
    const content = ref(body, "Contents").stream().toString("latin1");
    const resources = ref(body, "Resources").body;
    const lines: DrawnLine[] = [];
    for (const [, x, y, name, points, items = ""] of content.matchAll(
      /1 0 0 1 ([\d.]+) ([\d.]+) Tm\s+\/(F\d+) ([\d.]+) Tf\s+\[(.*)\] TJ/g,
    )) {
      const fontId = new RegExp(`/${name} (\\d+) 0 R`).exec(resources)?.[1];
      const { font, scale, letters, widths, ...rest } = openFont(fontId ?? "");
      const size = Number(points);
      const unit = size / 1000;
      let at = Number(x);
      const base = HEIGHT - Number(y);
      const line: DrawnLine = {
        text: "",
        size,
        font: rest.name,
        left: Number.POSITIVE_INFINITY,
        right: 0,
        top: Number.POSITIVE_INFINITY,
        bottom: 0,
        missing: 0,
      };
      for (const [, hex, space] of items.matchAll(/<(\w+)>|(-?[\d.]+)/g)) {
        if (space !== undefined) at -= Number(space) * unit;
        for (const code of hex?.match(/.{4}/g) ?? []) {
          const glyph = Number.parseInt(code, 16);
          const letter = letters.get(glyph);
          line.text += letter ?? "";
          if (!glyph || !letter) line.missing += 1;
          const { minX, maxX, minY, maxY } = font.getGlyph(glyph).bbox;
          if (Number.isFinite(minX) && maxX > minX) {
            line.left = Math.min(line.left, at + minX * scale * unit);
            line.right = Math.max(line.right, at + maxX * scale * unit);
            line.top = Math.min(line.top, base - maxY * scale * unit);
            line.bottom = Math.max(line.bottom, base - minY * scale * unit);
          }
          at += (widths[glyph] ?? Number.NaN) * unit;
        }
      }
      lines.push(line);
    }
    const rules = [
      ...content.matchAll(/([\d.]+) [\d.]+ m\s+([\d.]+) [\d.]+ l/g),
    ].map(([, a, b]): [number, number] => [Number(a), Number(b)]);
    return { lines, rules };
  });
}

/** The text of the pages without their footers, with the lines joined. */
export function readText(bytes: Uint8Array): string {
  return readPdf(bytes)
    .flatMap((page) => page.lines.slice(0, -1).map((line) => line.text))
    .join(" ");
}

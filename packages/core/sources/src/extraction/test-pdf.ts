/**
 * Minimal pure-TypeScript PDF 1.4 generator for unit and integration tests.
 * Produces real multi-page PDFs with WinAnsi text and optional `/Author`
 * metadata so tests never rely on opaque binary blobs or real university guides.
 */

function escapePdfString(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    const code = text.charCodeAt(i);
    if (ch === "\\" || ch === "(" || ch === ")") {
      out += `\\${ch}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (ch === "…") {
      out += "\\205"; // WinAnsi ellipsis
    } else if (ch === "•") {
      out += "\\225"; // WinAnsi bullet
    } else if (ch === "–" || ch === "—") {
      out += ch === "–" ? "\\226" : "\\227"; // WinAnsi en and em dash
    } else if (code <= 0xff) {
      // Octal escape for WinAnsi / Latin-1 accented characters (e.g. á, é, í, ó, ú, ñ).
      out += `\\${code.toString(8).padStart(3, "0")}`;
    } else {
      out += " ";
    }
  }
  return out;
}

export type SyntheticPdfFont = "Helvetica" | "Times-Roman" | "Courier";

export type SyntheticPdfInput = {
  author?: string;
  title?: string;
  /** Outlined rectangles per page: x, y, width and height. */
  boxes?: [number, number, number, number][][];
  pages: (
    | string
    | {
        text: string;
        x: number;
        y: number;
        vertical?: boolean;
        fontSize?: number;
        font?: SyntheticPdfFont;
      }
  )[][];
};

const SYNTHETIC_FONTS: readonly SyntheticPdfFont[] = [
  "Helvetica",
  "Times-Roman",
  "Courier",
];

export function buildSyntheticPdf(input: SyntheticPdfInput): Uint8Array {
  const objects: string[] = [];
  const addObject = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  // Reserve object numbers: 1 = Catalog, 2 = Pages, 3 = primary Font (/F1)
  addObject(""); // 1
  addObject(""); // 2
  const fontObjId = addObject(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  const extraFonts = new Set<SyntheticPdfFont>();
  for (const lines of input.pages) {
    for (const line of lines) {
      if (
        typeof line !== "string" &&
        line.font &&
        line.font !== "Helvetica" &&
        SYNTHETIC_FONTS.includes(line.font)
      ) {
        extraFonts.add(line.font);
      }
    }
  }
  const fontKeys = new Map<SyntheticPdfFont, string>([["Helvetica", "F1"]]);
  const fontResourceParts = [`/F1 ${fontObjId} 0 R`];
  for (const font of extraFonts) {
    const key = `F${fontKeys.size + 1}`;
    const id = addObject(
      `<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`,
    );
    fontKeys.set(font, key);
    fontResourceParts.push(`/${key} ${id} 0 R`);
  }
  const fontResources = fontResourceParts.join(" ");

  const pageIds: number[] = [];
  for (const [index, lines] of input.pages.entries()) {
    const ops: string[] = [
      ...(input.boxes?.[index] ?? []).map((box) => `${box.join(" ")} re S`),
      "BT",
      "/F1 11 Tf",
    ];
    let activeFont = "F1";
    let activeSize = 11;
    let y = 760;
    for (const line of lines) {
      const position =
        typeof line === "string" ? { text: line, x: 48, y } : line;
      const fontKey = fontKeys.get(position.font ?? "Helvetica") ?? "F1";
      const fontSize = position.fontSize ?? 11;
      if (fontKey !== activeFont || fontSize !== activeSize) {
        ops.push(`/${fontKey} ${fontSize} Tf`);
        activeFont = fontKey;
        activeSize = fontSize;
      }
      ops.push(
        `${position.vertical ? "0 1 -1 0" : "1 0 0 1"} ${position.x} ${position.y} Tm (${escapePdfString(position.text)}) Tj`,
      );
      y -= 16;
    }
    ops.push("ET");
    const stream = ops.join("\n");
    const contentId = addObject(
      `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObject(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << ${fontResources} >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let infoId: number | null = null;
  if (input.author || input.title) {
    const infoParts: string[] = [];
    if (input.author)
      infoParts.push(`/Author (${escapePdfString(input.author)})`);
    if (input.title) infoParts.push(`/Title (${escapePdfString(input.title)})`);
    infoId = addObject(`<< ${infoParts.join(" ")} >>`);
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }

  const infoRef = infoId ? ` /Info ${infoId} 0 R` : "";
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${infoRef} >>\n`;
  pdf += `startxref\n${xrefOffset}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

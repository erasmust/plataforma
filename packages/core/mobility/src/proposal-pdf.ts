import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalBlockItem,
  type ProposalBlockStatus,
  type ProposalSnapshot,
} from "./proposal-types.ts";

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN_X = 48;
const MARGIN_TOP = 54;
const MARGIN_BOTTOM = 56;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const CP1252_EXTRA: ReadonlyMap<number, number> = new Map([
  [0x20ac, 0x80], // €
  [0x201a, 0x82], // ‚
  [0x0192, 0x83], // ƒ
  [0x201e, 0x84], // „
  [0x2026, 0x85], // …
  [0x2020, 0x86], // †
  [0x2021, 0x87], // ‡
  [0x02c6, 0x88], // ˆ
  [0x2030, 0x89], // ‰
  [0x0160, 0x8a], // Š
  [0x2039, 0x8b], // ‹
  [0x0152, 0x8c], // Œ
  [0x017d, 0x8e], // Ž
  [0x2018, 0x91], // ‘
  [0x2019, 0x92], // ’
  [0x201c, 0x93], // “
  [0x201d, 0x94], // ”
  [0x2022, 0x95], // •
  [0x2013, 0x96], // –
  [0x2014, 0x97], // —
  [0x02dc, 0x98], // ˜
  [0x2122, 0x99], // ™
  [0x0161, 0x9a], // š
  [0x203a, 0x9b], // ›
  [0x0153, 0x9c], // œ
  [0x017e, 0x9e], // ž
  [0x0178, 0x9f], // Ÿ
]);

const SPECIAL_ASCII_FALLBACK: ReadonlyMap<string, string> = new Map([
  ["Ł", "L"],
  ["ł", "l"],
  ["Ø", "O"],
  ["ø", "o"],
  ["Đ", "D"],
  ["đ", "d"],
  ["ß", "ss"],
]);

function mapCharToWinAnsi(char: string): number[] {
  const code = char.codePointAt(0);
  if (code === undefined) return [];
  if (code === 0x09 || code === 0x0a || code === 0x0d) return [0x20];
  if (code >= 0x20 && code <= 0x7e) return [code];
  if (code >= 0xa0 && code <= 0xff) return [code];
  const extra = CP1252_EXTRA.get(code);
  if (extra !== undefined) return [extra];

  const special = SPECIAL_ASCII_FALLBACK.get(char);
  if (special) {
    return [...special].map((c) => c.charCodeAt(0));
  }

  const stripped = char.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  if (stripped.length > 0 && stripped !== char) {
    const out: number[] = [];
    for (const c of stripped) {
      const cp = c.codePointAt(0) ?? 0x3f;
      if (cp >= 0x20 && cp <= 0x7e) out.push(cp);
      else if (cp >= 0xa0 && cp <= 0xff) out.push(cp);
      else out.push(0x3f);
    }
    return out;
  }

  return [0x3f];
}

/**
 * Encodes text as a PDF literal string `(...)` using WinAnsiEncoding bytes so
 * Spanish accents, `ñ`, `¿`, `¡`, `«`, `»`, `—` and `€` render and stay
 * searchable in PDF viewers.
 */
function encodePdfLiteral(text: string): Uint8Array {
  const bytes: number[] = [0x28]; // '('
  for (const ch of text) {
    for (const byte of mapCharToWinAnsi(ch)) {
      if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
        bytes.push(0x5c, byte);
      } else {
        bytes.push(byte);
      }
    }
  }
  bytes.push(0x29); // ')'
  return new Uint8Array(bytes);
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0x7f;
  }
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function statusLabel(status: ProposalBlockStatus): string {
  switch (status) {
    case "recomendada":
      return "Recomendada";
    case "condicional":
      return "Condicional";
    case "sin_evaluar":
      return "Sin evaluar";
  }
}

const CREDIT_SCALE = 10_000n;

function parseScaledCredits(value: string): bigint {
  const [intPart = "0", fracPart = ""] = value.trim().split(".");
  const paddedFrac = fracPart.padEnd(4, "0").slice(0, 4);
  return BigInt(intPart) * CREDIT_SCALE + BigInt(paddedFrac);
}

function formatScaledCredits(scaled: bigint): string {
  const whole = scaled / CREDIT_SCALE;
  const frac = scaled % CREDIT_SCALE;
  if (frac === 0n) return whole.toString();
  const fracStr = frac.toString().padStart(4, "0").replace(/0+$/, "");
  return `${whole.toString()}.${fracStr}`;
}

/** Exact integer-scaled sum of credits grouped by credit system (never float). */
function summarizeCredits(items: readonly ProposalBlockItem[]): string {
  const totals = new Map<string, bigint>();
  for (const item of items) {
    const prev = totals.get(item.creditsSystem) ?? 0n;
    totals.set(
      item.creditsSystem,
      prev + parseScaledCredits(item.creditsValue),
    );
  }
  return [...totals.entries()]
    .map(([system, sum]) => `${formatScaledCredits(sum)} ${system}`)
    .join(" + ");
}

function formatPdfDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "D:19700101000000Z";
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function formatHumanUtcDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").slice(0, 19).concat(" UTC");
}

type StyledLine = {
  text: string;
  font: "F1" | "F2";
  size: number;
  indent: number;
  spaceBefore?: number;
  spaceAfter?: number;
  ruleBelow?: boolean;
};

function wrapText(
  text: string,
  fontSize: number,
  indent: number,
  bold: boolean,
): string[] {
  const available = CONTENT_WIDTH - indent;
  // Conservative Helvetica average glyph width factor so text never overflows right margin.
  const avgCharWidth = fontSize * (bold ? 0.56 : 0.52);
  const maxChars = Math.max(20, Math.floor(available / avgCharWidth));
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [""];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxChars) {
        const chunk = word.slice(i, i + maxChars);
        if (chunk.length === maxChars) {
          lines.push(chunk);
        } else {
          current = chunk;
        }
      }
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function buildDocumentLines(
  snapshot: ProposalSnapshot,
  versionNumber: number,
): StyledLine[] {
  const lines: StyledLine[] = [];

  const pushWrapped = (
    text: string,
    options: {
      font?: "F1" | "F2";
      size?: number;
      indent?: number;
      spaceBefore?: number;
      spaceAfter?: number;
      ruleBelow?: boolean;
    } = {},
  ) => {
    const font = options.font ?? "F1";
    const size = options.size ?? 10;
    const indent = options.indent ?? 0;
    const wrapped = wrapText(text, size, indent, font === "F2");
    wrapped.forEach((lineText, index) => {
      lines.push({
        text: lineText,
        font,
        size,
        indent,
        spaceBefore: index === 0 ? options.spaceBefore : 0,
        spaceAfter: index === wrapped.length - 1 ? options.spaceAfter : 0,
        ruleBelow: index === wrapped.length - 1 ? options.ruleBelow : false,
      });
    });
  };

  // Prominent unofficial banner & mandatory recommendation notice.
  pushWrapped(
    `${PROPOSAL_UNOFFICIAL_MARK} — Propuesta académica orientativa (Versión ${versionNumber})`,
    { font: "F2", size: 15, spaceAfter: 4 },
  );
  pushWrapped(PROPOSAL_RECOMMENDATION_NOTICE, {
    font: "F2",
    size: 11,
    spaceAfter: 8,
    ruleBelow: true,
  });

  // Proposal metadata.
  pushWrapped(snapshot.title, { font: "F2", size: 13, spaceBefore: 8 });
  pushWrapped(
    `Versión: ${versionNumber} · Guardada: ${formatHumanUtcDate(snapshot.savedAt)} · Curso: ${snapshot.academicYear ?? "No especificado"} · Periodo: ${snapshot.period}`,
    { size: 9.5, spaceAfter: 6 },
  );

  pushWrapped(
    `Institución de origen: ${snapshot.originInstitution.name} (${snapshot.originInstitution.code}, ${snapshot.originInstitution.country})`,
    { font: "F2", size: 10 },
  );
  pushWrapped(`Fuente origen: ${snapshot.originInstitution.sourceUrl}`, {
    size: 8.5,
    indent: 10,
    spaceAfter: 4,
  });

  pushWrapped(
    `Institución de destino: ${snapshot.destinationInstitution.name} (${snapshot.destinationInstitution.code}, ${snapshot.destinationInstitution.country})`,
    { font: "F2", size: 10 },
  );
  pushWrapped(`Fuente destino: ${snapshot.destinationInstitution.sourceUrl}`, {
    size: 8.5,
    indent: 10,
    spaceAfter: 8,
    ruleBelow: true,
  });

  // Section 1: N:M blocks.
  pushWrapped("1. Bloques de asignaturas propuestas (N:M)", {
    font: "F2",
    size: 12,
    spaceBefore: 8,
    spaceAfter: 4,
  });

  if (snapshot.blocks.length === 0) {
    pushWrapped("Sin bloques de asignaturas registrados en esta versión.", {
      size: 10,
      indent: 8,
      spaceAfter: 6,
    });
  } else {
    snapshot.blocks.forEach((block, index) => {
      pushWrapped(
        `Bloque ${index + 1} (${block.id}) · Estado: ${statusLabel(block.status)}`,
        { font: "F2", size: 10.5, spaceBefore: 6, spaceAfter: 2 },
      );

      pushWrapped(`Origen (${summarizeCredits(block.originItems)}):`, {
        font: "F2",
        size: 9.5,
        indent: 8,
      });
      for (const item of block.originItems) {
        const meta = [
          `${item.creditsValue} ${item.creditsSystem}`,
          `periodo ${item.period}`,
          item.academicYear ? `curso ${item.academicYear}` : null,
          item.sourceDate ? `fecha ${item.sourceDate}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        pushWrapped(`- [${item.code}] ${item.title} (${meta})`, {
          size: 9.5,
          indent: 16,
        });
        if (item.sourceUrl) {
          pushWrapped(`Fuente: ${item.sourceUrl}`, {
            size: 8.5,
            indent: 24,
          });
        }
      }

      pushWrapped(`Destino (${summarizeCredits(block.destinationItems)}):`, {
        font: "F2",
        size: 9.5,
        indent: 8,
        spaceBefore: 2,
      });
      for (const item of block.destinationItems) {
        const meta = [
          `${item.creditsValue} ${item.creditsSystem}`,
          `periodo ${item.period}`,
          item.academicYear ? `curso ${item.academicYear}` : null,
          item.sourceDate ? `fecha ${item.sourceDate}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        pushWrapped(`- [${item.code}] ${item.title} (${meta})`, {
          size: 9.5,
          indent: 16,
        });
        if (item.sourceUrl) {
          pushWrapped(`Fuente: ${item.sourceUrl}`, {
            size: 8.5,
            indent: 24,
          });
        }
      }

      if (block.analysisId) {
        pushWrapped(`Referencia de análisis: ${block.analysisId}`, {
          size: 8.5,
          indent: 8,
          spaceBefore: 2,
        });
      }
      if (block.notes) {
        pushWrapped(`Notas: ${block.notes}`, {
          size: 9.5,
          indent: 8,
          spaceBefore: 2,
        });
      }
      if (block.citations.length > 0) {
        pushWrapped("Citas literales:", {
          font: "F2",
          size: 9,
          indent: 8,
          spaceBefore: 2,
        });
        for (const citation of block.citations) {
          pushWrapped(`«${citation.quote}»`, { size: 9, indent: 16 });
          const prov = [
            citation.sourceUrl,
            citation.capturedAt ? `captura ${citation.capturedAt}` : null,
            citation.locator ? citation.locator : null,
          ]
            .filter(Boolean)
            .join(" · ");
          pushWrapped(prov, { size: 8, indent: 20 });
        }
      }
    });
  }

  // Section 2: Rules snapshot.
  pushWrapped("2. Normas consultadas (versiones congeladas)", {
    font: "F2",
    size: 12,
    spaceBefore: 10,
    spaceAfter: 4,
  });

  if (snapshot.rules.length === 0) {
    pushWrapped("Sin normas enlazadas en esta versión.", {
      size: 9.5,
      indent: 8,
      spaceAfter: 4,
    });
  } else {
    for (const r of snapshot.rules) {
      const validity = r.validUntil
        ? `${r.validFrom} a ${r.validUntil}`
        : `desde ${r.validFrom}`;
      const stateText = r.status === "published" ? "Publicada" : "Borrador";
      pushWrapped(
        `- Norma ${r.type} (${r.id}) · ${stateText} · Vigencia: ${validity}`,
        { font: "F2", size: 9.5, indent: 8, spaceBefore: 3 },
      );
      pushWrapped(`Cita literal: «${r.sourceQuote}»`, {
        size: 9,
        indent: 16,
      });
      pushWrapped(`Fuente: ${r.sourceUrl}`, { size: 8.5, indent: 16 });
    }
  }

  // Section 3: Provenance (editions, fragments and sources).
  pushWrapped("3. Fuentes, ediciones y fechas registradas", {
    font: "F2",
    size: 12,
    spaceBefore: 10,
    spaceAfter: 4,
  });

  if (snapshot.editions.length > 0) {
    for (const ed of snapshot.editions) {
      const dates = [
        ed.capturedAt ? `captura ${ed.capturedAt}` : null,
        ed.publishedAt ? `publicación ${ed.publishedAt}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      pushWrapped(
        `- Edición ${ed.code} (${ed.academicYear}, ${ed.creditsValue} ${ed.creditsSystem}, ${ed.periodNormalized}): ${ed.title}`,
        { size: 9, indent: 8 },
      );
      pushWrapped(
        `URL: ${ed.sourceUrl ?? "No consta"}${dates ? ` · ${dates}` : ""}`,
        { size: 8, indent: 16 },
      );
    }
  }

  if (snapshot.fragments.length > 0) {
    for (const frag of snapshot.fragments) {
      pushWrapped(
        `- Fragmento ${frag.fragmentId} (${frag.field}): «${frag.text}»`,
        { size: 8.5, indent: 8 },
      );
      pushWrapped(
        `URL: ${frag.sourceUrl} · captura ${frag.capturedAt}${frag.textFingerprint ? ` · huella ${frag.textFingerprint.slice(0, 16)}` : ""}`,
        { size: 8, indent: 16 },
      );
    }
  }

  if (snapshot.editions.length === 0 && snapshot.fragments.length === 0) {
    pushWrapped(
      `Fuentes institucionales registradas en ${formatHumanUtcDate(snapshot.savedAt)}.`,
      { size: 9, indent: 8 },
    );
  }

  // Section 4: Doubts.
  pushWrapped("4. Dudas abiertas y seguimiento", {
    font: "F2",
    size: 12,
    spaceBefore: 10,
    spaceAfter: 4,
  });

  if (snapshot.doubts.length === 0) {
    pushWrapped("Sin dudas abiertas registradas en esta versión.", {
      size: 9.5,
      indent: 8,
    });
  } else {
    for (const doubt of snapshot.doubts) {
      const badge = doubt.resolved ? "[Resuelta]" : "[Abierta]";
      const scope = doubt.blockId ? ` (bloque ${doubt.blockId})` : "";
      pushWrapped(`- ${badge}${scope} ${doubt.text}`, {
        size: 9.5,
        indent: 8,
        spaceBefore: 2,
      });
      if (doubt.sourceUrl) {
        pushWrapped(`Referencia: ${doubt.sourceUrl}`, {
          size: 8,
          indent: 16,
        });
      }
    }
  }

  return lines;
}

type PlacedLine = {
  text: string;
  font: "F1" | "F2";
  size: number;
  x: number;
  y: number;
  ruleBelow: boolean;
};

function paginateLines(lines: readonly StyledLine[]): PlacedLine[][] {
  const pages: PlacedLine[][] = [];
  let currentPage: PlacedLine[] = [];
  let cursorY = PAGE_HEIGHT - MARGIN_TOP;

  for (const line of lines) {
    const leading = Math.ceil(line.size * 1.35);
    const spaceBefore = currentPage.length === 0 ? 0 : (line.spaceBefore ?? 0);
    const needed = spaceBefore + leading + (line.spaceAfter ?? 0);

    if (cursorY - needed < MARGIN_BOTTOM && currentPage.length > 0) {
      pages.push(currentPage);
      currentPage = [];
      cursorY = PAGE_HEIGHT - MARGIN_TOP;
    } else {
      cursorY -= spaceBefore;
    }

    currentPage.push({
      text: line.text,
      font: line.font,
      size: line.size,
      x: MARGIN_X + line.indent,
      y: cursorY,
      ruleBelow: Boolean(line.ruleBelow),
    });

    cursorY -= leading + (line.spaceAfter ?? 0);
  }

  if (currentPage.length > 0 || pages.length === 0) {
    pages.push(currentPage);
  }
  return pages;
}

function buildPageStream(
  placedLines: readonly PlacedLine[],
  pageIndex: number,
  totalPages: number,
  versionNumber: number,
): Uint8Array {
  const chunks: Uint8Array[] = [];

  for (const line of placedLines) {
    chunks.push(
      asciiBytes(
        `BT /${line.font} ${line.size} Tf 1 0 0 1 ${line.x} ${line.y} Tm `,
      ),
      encodePdfLiteral(line.text),
      asciiBytes(" Tj ET\n"),
    );
    if (line.ruleBelow) {
      const ruleY = line.y - 4;
      chunks.push(
        asciiBytes(
          `0.5 w ${MARGIN_X} ${ruleY} m ${PAGE_WIDTH - MARGIN_X} ${ruleY} l S\n`,
        ),
      );
    }
  }

  // Footer with NO OFICIAL mark on every page.
  const footerText = `${PROPOSAL_UNOFFICIAL_MARK} · ${PROPOSAL_RECOMMENDATION_NOTICE} · v${versionNumber} · Página ${pageIndex + 1} de ${totalPages}`;
  chunks.push(
    asciiBytes(
      `0.4 w ${MARGIN_X} ${MARGIN_BOTTOM - 14} m ${PAGE_WIDTH - MARGIN_X} ${MARGIN_BOTTOM - 14} l S\n`,
    ),
    asciiBytes(`BT /F1 8 Tf 1 0 0 1 ${MARGIN_X} ${MARGIN_BOTTOM - 26} Tm `),
    encodePdfLiteral(footerText),
    asciiBytes(" Tj ET\n"),
  );

  return concatBytes(chunks);
}

/**
 * Generates a deterministic, searchable PDF 1.4 document from an immutable
 * `ProposalSnapshot` without external dependencies or a browser engine.
 *
 * The same snapshot and version number always yield byte-for-byte identical
 * output (and therefore the exact same SHA-256 key in `@ea/files`).
 */
export function renderProposalPdf(
  snapshot: ProposalSnapshot,
  versionNumber: number,
): Uint8Array {
  const lines = buildDocumentLines(snapshot, versionNumber);
  const pages = paginateLines(lines);

  const objectBodies: Uint8Array[] = [];
  const pageObjectIds: number[] = [];

  // Placeholder slots for objects 1..5:
  // 1: Catalog, 2: Info, 3: Pages, 4: Helvetica, 5: Helvetica-Bold
  objectBodies.push(new Uint8Array(0)); // 1
  objectBodies.push(new Uint8Array(0)); // 2
  objectBodies.push(new Uint8Array(0)); // 3
  objectBodies.push(
    asciiBytes(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ),
  ); // 4
  objectBodies.push(
    asciiBytes(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ),
  ); // 5

  pages.forEach((placed, idx) => {
    const streamBytes = buildPageStream(
      placed,
      idx,
      pages.length,
      versionNumber,
    );
    const streamObjId = objectBodies.length + 1;
    objectBodies.push(
      concatBytes([
        asciiBytes(`<< /Length ${streamBytes.byteLength} >>\nstream\n`),
        streamBytes,
        asciiBytes("endstream"),
      ]),
    );

    const pageObjId = objectBodies.length + 1;
    pageObjectIds.push(pageObjId);
    objectBodies.push(
      asciiBytes(
        `<< /Type /Page /Parent 3 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents ${streamObjId} 0 R >>`,
      ),
    );
  });

  objectBodies[0] = asciiBytes("<< /Type /Catalog /Pages 3 0 R >>");
  objectBodies[1] = concatBytes([
    asciiBytes("<< /Title "),
    encodePdfLiteral(
      `${PROPOSAL_UNOFFICIAL_MARK} - ${snapshot.title} (v${versionNumber})`,
    ),
    asciiBytes(" /Subject "),
    encodePdfLiteral(PROPOSAL_RECOMMENDATION_NOTICE),
    asciiBytes(
      snapshot.schemaVersion === 2
        ? " /Producer (Erasmust) /CreationDate ("
        : " /Producer (Erasmus Academic) /CreationDate (",
    ),
    asciiBytes(formatPdfDate(snapshot.savedAt)),
    asciiBytes(") >>"),
  ]);
  objectBodies[2] = asciiBytes(
    `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjectIds.length} >>`,
  );

  const outputParts: Uint8Array[] = [];
  // Standard PDF 1.4 header + binary marker comment.
  const header = concatBytes([
    asciiBytes("%PDF-1.4\n"),
    new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]),
  ]);
  outputParts.push(header);
  let offset = header.byteLength;

  const offsets: number[] = [];
  objectBodies.forEach((body, idx) => {
    const objId = idx + 1;
    offsets.push(offset);
    const objChunk = concatBytes([
      asciiBytes(`${objId} 0 obj\n`),
      body,
      asciiBytes("\nendobj\n"),
    ]);
    outputParts.push(objChunk);
    offset += objChunk.byteLength;
  });

  const xrefOffset = offset;
  const xrefLines = [
    "xref",
    `0 ${objectBodies.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((pos) => `${String(pos).padStart(10, "0")} 00000 n `),
  ];
  const trailer = [
    ...xrefLines,
    "trailer",
    `<< /Size ${objectBodies.length + 1} /Root 1 0 R /Info 2 0 R >>`,
    "startxref",
    String(xrefOffset),
    "%%EOF\n",
  ].join("\n");

  outputParts.push(asciiBytes(trailer));
  return concatBytes(outputParts);
}

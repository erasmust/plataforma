/** The part of a draft that counts for its size, as the editor sends it. */
type DraftFields = {
  title: string;
  academicYear: string | null;
  period: string;
  blocks: { id: string }[];
  doubts: { id: string }[];
};

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export function draftFields(draft: DraftFields): DraftFields {
  const { title, academicYear, period, blocks, doubts } = draft;
  return { title, academicYear, period, blocks, doubts };
}

const url = (length: number) => "https://x.example.test/".padEnd(length, "a");

function paddingBlock(id: string) {
  const course = (side: string) => ({
    editionId: null,
    courseId: null,
    code: `RELLENO-${side}`,
    // Two bytes in a letter: the limit counts bytes.
    title: "Asignatura ficticia de diseño",
    creditsValue: "6",
    creditsSystem: "ECTS",
    period: "S1",
    academicYear: null,
    sourceUrl: null,
    sourceDate: null,
    extractionId: null,
  });
  return {
    id,
    status: "sin_evaluar",
    originItems: [course("ORIGEN")],
    destinationItems: [course("DESTINO")],
    analysisId: null,
    ruleIds: [],
    citations: Array.from({ length: 50 }, () => ({
      fragmentId: null,
      quote: "x".repeat(2000),
      sourceUrl: url(2000),
      capturedAt: null,
      locator: null,
      textFingerprint: null,
    })),
    notes: null,
  };
}

/** Bytes it takes in a list that is not empty: with its comma. */
function paddingDoubt(id: string, bytes: number) {
  const doubt = (sourceUrl: string) => ({
    id,
    text: "x".repeat(1000),
    resolved: false,
    blockId: null,
    sourceUrl,
  });
  return doubt(url(bytes - 1 - bytesOf(doubt(""))));
}

/** The same draft with fictitious padding, up to exactly `bytes`. */
export function fillDraft(draft: DraftFields, bytes: number): DraftFields {
  const filled = draftFields(structuredClone(draft));
  filled.doubts.push(paddingDoubt("relleno", 1500));
  const missing = () => bytes - bytesOf(filled);
  while (missing() > 230_000)
    filled.blocks.push(paddingBlock(`relleno-${filled.blocks.length}`));
  while (missing() > 0) {
    const left = missing();
    const next = left > 4200 ? 2900 : left > 3000 ? 1500 : left;
    filled.doubts.push(paddingDoubt(`relleno-${filled.doubts.length}`, next));
  }
  if (missing() !== 0) throw new Error("The draft cannot be filled exactly");
  return filled;
}

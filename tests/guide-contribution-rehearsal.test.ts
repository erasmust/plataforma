import { InvalidSourceUrlError, sha256Hex } from "@ea/sources";
import { expect, it } from "vitest";
import {
  actors,
  createRehearsal,
  firstTopic,
  type GuideAvailability,
  makeGuidePdf,
  makeTranscriptPdf,
  officialUrl,
  personalMarkers,
  secondTopic,
} from "./fixtures/guide-contribution.ts";

function setup(availability: GuideAvailability = "missing") {
  return createRehearsal(availability);
}

it("prefers the fictional official link and keeps a PDF alternative with independent provenance and versions", async () => {
  const { rehearsal, originals } = setup();
  const linked = await rehearsal.submit(actors.owner, {
    documentKind: "guide",
    link: officialUrl,
    pdf: makeGuidePdf(secondTopic),
  });
  const first = rehearsal.read(actors.owner, linked, "private");
  expect(first).toMatchObject({
    version: 1,
    provenance: { kind: "official-link", url: officialUrl },
    status: "Sin verificar",
  });
  expect(rehearsal.reviewEvidence(actors.reviewer, linked)).toMatchObject({
    version: linked,
    provenance: first.provenance,
    fields: { code: "FIC-420", contents: firstTopic },
  });
  expect(originals.size).toBe(0);

  const pdf = makeGuidePdf(secondTopic);
  const uploaded = await rehearsal.submit(actors.owner, {
    documentKind: "guide",
    pdf,
  });
  const second = rehearsal.read(actors.owner, uploaded, "private");
  expect(second).toMatchObject({
    version: 2,
    provenance: { kind: "pdf", fixtureId: "guide-420-revised" },
    status: "Sin verificar",
    fingerprints: { fileSha256: sha256Hex(pdf) },
  });
  expect(rehearsal.reviewEvidence(actors.reviewer, uploaded)).toMatchObject({
    version: uploaded,
    provenance: second.provenance,
    fields: { contents: secondTopic },
  });
  expect(rehearsal.read(actors.owner, linked, "private")).toEqual(first);
  expect(originals.get(uploaded)).toEqual(pdf);
});

it("fingerprints the cleaned HTML projection in document order", async () => {
  const { rehearsal } = setup();
  const version = await rehearsal.submit(actors.owner, {
    documentKind: "guide",
    link: officialUrl,
  });
  const cleanText =
    "GUIA DOCENTE FICTICIA\nCodigo: FIC-420\n\nCONTENIDOS\nConstruir modelos con datos ficticios.";
  expect(
    rehearsal.read(actors.owner, version, "private").fingerprints,
  ).toMatchObject({
    normalizedTextSha256: sha256Hex(cleanText),
    normalizerVersion: "guide-contribution-fixture-html@2",
  });
  const evidence = rehearsal.reviewEvidence(actors.reviewer, version);
  expect(evidence).toMatchObject({
    document: {
      sections: [
        { heading: "GUIA DOCENTE FICTICIA", text: "Codigo: FIC-420" },
        { heading: "CONTENIDOS", text: firstTopic },
      ],
    },
    pii: { breakdown: { inlineZones: 1, emails: 1 } },
  });
  for (const marker of Object.values(personalMarkers)) {
    expect(JSON.stringify(evidence)).not.toContain(marker);
  }
});

it("retains each PDF version and fingerprints its cleaned projection separately from the original", async () => {
  const { rehearsal, originals } = setup();
  const firstPdf = makeGuidePdf();
  const first = await rehearsal.submit(actors.owner, {
    documentKind: "guide",
    pdf: firstPdf,
  });
  const secondPdf = makeGuidePdf(secondTopic);
  const second = await rehearsal.submit(actors.owner, {
    documentKind: "guide",
    pdf: secondPdf,
  });
  const clean = rehearsal.reviewEvidence(actors.reviewer, first);
  const cleanText = clean.document.pages.map((page) => page.text).join("\n");
  expect(cleanText).toBe(
    "GUIA DOCENTE FICTICIA\nCodigo: FIC-420\nContacto\nCONTENIDOS\nConstruir modelos con datos ficticios.",
  );
  expect(rehearsal.read(actors.owner, first, "private")).toMatchObject({
    version: first,
    provenance: { kind: "pdf", fixtureId: "guide-420-original" },
    fingerprints: {
      fileSha256: sha256Hex(firstPdf),
      normalizedTextSha256: sha256Hex(cleanText),
      normalizerVersion: "guide-contribution-fixture@1",
    },
  });
  expect(sha256Hex(firstPdf)).not.toBe(sha256Hex(cleanText));
  expect(rehearsal.reviewEvidence(actors.reviewer, second)).toMatchObject({
    fields: { contents: secondTopic },
  });
  expect(originals.get(first)).toEqual(firstPdf);
  expect(originals.get(second)).toEqual(secondPdf);
  expect(rehearsal.remove(actors.owner, first)).toBe(true);
  expect(originals.has(first)).toBe(false);
  expect(originals.get(second)).toEqual(secondPdf);
});

it("keeps version 1 and its original local to each rehearsal, including on removal", async () => {
  const first = setup();
  const second = setup();
  const firstPdf = makeGuidePdf();
  const secondPdf = makeGuidePdf(secondTopic);
  for (const [scenario, pdf] of [
    [first, firstPdf],
    [second, secondPdf],
  ] as const) {
    await expect(
      scenario.rehearsal.submit(actors.owner, { documentKind: "guide", pdf }),
    ).resolves.toBe(1);
  }

  const firstEntry = first.rehearsal.read(actors.owner, 1, "private");
  const secondEntry = second.rehearsal.read(actors.owner, 1, "private");
  expect(firstEntry.fingerprints.fileSha256).toBe(sha256Hex(firstPdf));
  expect(secondEntry.fingerprints.fileSha256).toBe(sha256Hex(secondPdf));
  expect(first.originals.get(1)).toEqual(firstPdf);
  expect(second.originals.get(1)).toEqual(secondPdf);

  for (const exists of [true, false]) {
    expect(first.rehearsal.remove(actors.owner, 1)).toBe(exists);
    expectNoRetention(first);
    expect(second.originals.get(1)).toEqual(secondPdf);
    expect(second.rehearsal.read(actors.owner, 1, "private")).toEqual(
      secondEntry,
    );
  }
});

function expectNoRetention({ rehearsal, originals }: ReturnType<typeof setup>) {
  expect(originals.size).toBe(0);
  expect(() => rehearsal.read(actors.owner, 1, "private")).toThrow("forbidden");
  expect(() => rehearsal.reviewEvidence(actors.reviewer, 1)).toThrow(
    "forbidden",
  );
}

it.each([
  ["official link", { link: officialUrl }],
  ["PDF", { pdf: makeGuidePdf() }],
] as const)(
  "rejects submission via %s if the owner's authorization is revoked during preparation",
  async (_, candidate) => {
    const scenario = setup();
    const actor = structuredClone(actors.owner);
    const input = { documentKind: "guide", ...candidate } as const;
    const pending = scenario.rehearsal.submit(actor, input);
    expectNoRetention(scenario);
    // submit has reached the preparation await and has yet to confirm.
    actor.memberships = structuredClone(actors.revokedOwner.memberships);
    await expect(pending).rejects.toThrow("forbidden");
    expectNoRetention(scenario);

    await expect(scenario.rehearsal.submit(actors.owner, input)).resolves.toBe(
      1,
    );
    expect(scenario.rehearsal.read(actors.owner, 1, "private")).toMatchObject({
      status: "Sin verificar",
    });
    expect(scenario.originals.get(1)).toEqual(
      "pdf" in candidate ? candidate.pdf : undefined,
    );
  },
);

it.each(["available", "unknown"] as const)(
  "rejects a link and an allowed PDF when catalog availability is %s",
  async (availability) => {
    const scenario = setup(availability);
    for (const candidate of [{ link: officialUrl }, { pdf: makeGuidePdf() }]) {
      await expect(
        scenario.rehearsal.submit(actors.owner, {
          documentKind: "guide",
          ...candidate,
        }),
      ).rejects.toThrow("guide-not-confirmed-missing");
      expectNoRetention(scenario);
    }
  },
);

it.each([
  [
    "declared transcript",
    { documentKind: "transcript", link: officialUrl },
    "transcript",
  ],
  [
    "transcript with original heading",
    { documentKind: "guide", pdf: makeTranscriptPdf() },
    "unlisted-pdf-fixture",
  ],
  [
    "transcript with alternate heading",
    {
      documentKind: "guide",
      pdf: makeTranscriptPdf("HISTORIAL ACADEMICO FICTICIO"),
    },
    "unlisted-pdf-fixture",
  ],
  [
    "PDF with a guide heading and unlisted content",
    { documentKind: "guide", pdf: makeGuidePdf("Registro: SINTETICO-420") },
    "unlisted-pdf-fixture",
  ],
] as const)(
  "rejects %s before retaining anything",
  async (_, input, reason) => {
    const scenario = setup();
    const { rehearsal } = scenario;
    await expect(rehearsal.submit(actors.owner, input)).rejects.toThrow(reason);
    expectNoRetention(scenario);
    await expect(
      rehearsal.submit(actors.owner, {
        documentKind: "guide",
        link: officialUrl,
      }),
    ).resolves.toBe(1);
  },
);

it("fails closed on a malformed PDF and a non-HTTP link without silently switching inputs", async () => {
  const scenario = setup();
  const { rehearsal } = scenario;
  await expect(
    rehearsal.submit(actors.owner, {
      documentKind: "guide",
      link: "https://example.org/unknown",
      pdf: makeGuidePdf(),
    }),
  ).rejects.toThrow("unknown-fixture-link");
  expectNoRetention(scenario);
  await expect(
    rehearsal.submit(actors.owner, {
      documentKind: "guide",
      link: "file:///synthetic-guide",
      pdf: makeGuidePdf(),
    }),
  ).rejects.toThrow(InvalidSourceUrlError);
  expectNoRetention(scenario);
  await expect(
    rehearsal.submit(actors.owner, {
      documentKind: "guide",
      pdf: new TextEncoder().encode("not a PDF"),
    }),
  ).rejects.toThrow("unlisted-pdf-fixture");
  expectNoRetention(scenario);
});

it.each(["Revisada", "Rechazada"] as const)(
  "offers only cleaned evidence for review, records %s and permits deletion",
  async (verdict) => {
    const { rehearsal, originals } = setup();
    const pdf = makeGuidePdf();
    const version = await rehearsal.submit(actors.owner, {
      documentKind: "guide",
      pdf,
    });
    const originalText = new TextDecoder().decode(originals.get(version));
    const evidence = rehearsal.reviewEvidence(actors.reviewer, version);
    for (const marker of Object.values(personalMarkers)) {
      expect(originalText).toContain(marker);
      expect(JSON.stringify(evidence)).not.toContain(marker);
    }
    expect(evidence).toMatchObject({
      pii: { breakdown: { metadata: 1, inlineZones: 1, emails: 1 } },
      fragments: expect.arrayContaining([
        expect.objectContaining({
          text: firstTopic,
          locator: expect.objectContaining({ page: 1 }),
        }),
      ]),
    });
    rehearsal.decide(actors.reviewer, version, verdict);
    expect(rehearsal.read(actors.owner, version, "private")).toMatchObject({
      status: verdict,
    });
    expect(() => rehearsal.reviewEvidence(actors.reviewer, version)).toThrow(
      "forbidden",
    );
    expect(() =>
      rehearsal.decide(actors.reviewer, version, "Revisada"),
    ).toThrow("forbidden");
    expect(originals.has(version)).toBe(true);
    expect(rehearsal.remove(actors.owner, version)).toBe(true);
    expect(rehearsal.remove(actors.owner, version)).toBe(false);
    expect(originals.has(version)).toBe(false);
    expect(() => rehearsal.read(actors.owner, version, "private")).toThrow(
      "forbidden",
    );
    expect(() => rehearsal.reviewEvidence(actors.reviewer, version)).toThrow(
      "forbidden",
    );
  },
);

it.each([
  ["visitor", actors.visitor],
  ["peer", actors.peer],
  ["team without MFA", actors.teamWithoutMfa],
  ["institution-scoped team", actors.scopedTeam],
  ["expired team", actors.expiredTeam],
  ["revoked team", actors.revokedTeam],
  ["revoked owner", actors.revokedOwner],
  ["owner with a team role only", actors.ownerWithTeamRole],
] as const)(
  "denies contribution access to %s for present and missing versions",
  async (_, actor) => {
    const { rehearsal, originals } = setup();
    const version = await rehearsal.submit(actors.owner, {
      documentKind: "guide",
      pdf: makeGuidePdf(),
    });
    await expect(
      rehearsal.submit(actor, { documentKind: "guide", link: officialUrl }),
    ).rejects.toThrow("forbidden");
    for (const id of [version, version + 1]) {
      expect(() => rehearsal.read(actor, id, "private")).toThrow("forbidden");
      expect(() => rehearsal.reviewEvidence(actor, id)).toThrow("forbidden");
      expect(() => rehearsal.decide(actor, id, "Revisada")).toThrow(
        "forbidden",
      );
      expect(() => rehearsal.remove(actor, id)).toThrow("forbidden");
    }
    expect(originals.has(version)).toBe(true);
    expect(rehearsal.read(actors.owner, version, "private")).toMatchObject({
      status: "Sin verificar",
    });
  },
);

it.each(["Revisada", "Rechazada"] as const)(
  "separates owner and reviewer operations and denies academic use and sharing through %s",
  async (verdict) => {
    const { rehearsal } = setup();
    const version = await rehearsal.submit(actors.owner, {
      documentKind: "guide",
      link: officialUrl,
    });
    expect(() => rehearsal.reviewEvidence(actors.owner, version)).toThrow(
      "forbidden",
    );
    expect(() => rehearsal.decide(actors.owner, version, verdict)).toThrow(
      "forbidden",
    );
    expect(() => rehearsal.read(actors.reviewer, version, "private")).toThrow(
      "forbidden",
    );
    expect(() => rehearsal.remove(actors.reviewer, version)).toThrow(
      "forbidden",
    );
    for (const actor of Object.values(actors)) {
      expect(() => rehearsal.read(actor, version, "academic")).toThrow(
        "forbidden",
      );
      expect(() => rehearsal.read(actor, version, "sharing")).toThrow(
        "forbidden",
      );
    }
    rehearsal.decide(actors.reviewer, version, verdict);
    for (const actor of Object.values(actors)) {
      expect(() => rehearsal.read(actor, version, "academic")).toThrow(
        "forbidden",
      );
      expect(() => rehearsal.read(actor, version, "sharing")).toThrow(
        "forbidden",
      );
    }
  },
);

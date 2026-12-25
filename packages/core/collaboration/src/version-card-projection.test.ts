import { assert, describe, expect, it } from "vitest";
import {
  type CardVersion,
  projectCard,
  type VersionCard,
} from "./version-card-projection.ts";

const firstCourse = {
  code: "CS 101",
  title: "Synthetic Algorithms",
  creditsValue: "6",
  creditsSystem: "ECTS",
  sourceUrl: "https://catalog.example.test/guides/cs-101",
  quote: "Covers asymptotic analysis and graph traversal.",
};

const secondCourse = {
  code: "CS 204",
  title: "Synthetic Systems",
  creditsValue: "7.5",
  creditsSystem: "hp",
  sourceUrl: "http://catalog.example.test/guides/cs-204",
  quote: "Includes memory hierarchy and scheduling.",
};

const labQuestion = "Does the lab count toward the final grade?";
const languageQuestion = "Is the syllabus offered in English?";

const firstSubject = {
  ...firstCourse,
  id: "sub-1",
  notes: "Private student note",
};
const secondSubject = { ...secondCourse, id: "sub-2", notes: "" };

function makeVersion(overrides: Partial<CardVersion> = {}): CardVersion {
  return {
    versionId: "ver-1",
    ownerId: "owner-1",
    institutionId: "origin-inst",
    centreId: "origin-centre",
    caseCode: "case-A",
    destinationId: "dest-alpha",
    academicYear: "2026-27",
    period: "S1",
    versionNumber: 2,
    title: "Private draft title",
    subjects: [{ ...firstSubject }, { ...secondSubject }],
    doubts: [
      { id: "d-1", subjectId: "sub-1", text: labQuestion },
      { id: "d-2", subjectId: "sub-1", text: languageQuestion },
      { id: "d-3", subjectId: "sub-2", text: "Unselected doubt" },
    ],
    ...overrides,
  };
}

function expectedCard(questions: string[]): VersionCard {
  return {
    versionNumber: 2,
    destinationId: "dest-alpha",
    academicYear: "2026-27",
    period: "S1",
    subjects: [
      { ...firstCourse, questions },
      { ...secondCourse, questions: [] },
    ],
  };
}

describe("version card projection", () => {
  it.each([
    ["d-2", "d-1"],
    ["d-1", "d-2"],
  ])(
    "projects selected doubts in version order for %s and %s",
    (first, second) => {
      expect(projectCard(makeVersion(), [first, second])).toStrictEqual(
        expectedCard([labQuestion, languageQuestion]),
      );
    },
  );

  it("allows an empty private title and no doubts", () => {
    expect(
      projectCard(makeVersion({ title: "", doubts: [] }), []),
    ).toStrictEqual(expectedCard([]));
  });

  it("omits internal identifiers, unselected doubts and extra private properties", () => {
    const base = makeVersion();
    const version = {
      ...base,
      pdf: "raw-pdf-bytes",
      index: ["ver-1", "ver-2"],
      otherVersions: [{ versionNumber: 1 }],
      draftId: "draft-secret",
      subjects: base.subjects.map((subject, index) => ({
        ...subject,
        pdfUrl: `https://internal.example.test/pdf/${index}`,
        privateRank: index,
      })),
      doubts: base.doubts.map((doubt) => ({
        ...doubt,
        internalTag: "hidden-tag",
      })),
    };

    const card = projectCard(version, ["d-1"]);
    expect(card).toStrictEqual(expectedCard([labQuestion]));

    const serialized = JSON.stringify(card);
    for (const forbidden of [
      "ver-1",
      "owner-1",
      "origin-inst",
      "origin-centre",
      "case-A",
      "Private draft title",
      "sub-1",
      "sub-2",
      "Private student note",
      "Unselected doubt",
      "raw-pdf-bytes",
      "draft-secret",
      "otherVersions",
      "pdfUrl",
      "privateRank",
      "hidden-tag",
      "d-1",
      "d-2",
      "d-3",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("leaves inputs untouched and preserves the card when inputs change", () => {
    const version = makeVersion();
    const snapshot = structuredClone(version);
    const selected = ["d-1"];
    const card = projectCard(version, selected);

    expect(version).toStrictEqual(snapshot);
    expect(selected).toStrictEqual(["d-1"]);

    const [subject] = version.subjects;
    const [doubt] = version.doubts;
    assert.isDefined(subject);
    assert.isDefined(doubt);
    version.destinationId = "mutated-dest";
    subject.title = "Mutated input title";
    doubt.text = "Mutated input doubt";
    version.subjects.pop();
    selected.push("d-2");

    expect(card).toStrictEqual(expectedCard([labQuestion]));
  });

  it("keeps the input and later cards intact when one card changes", () => {
    const version = makeVersion();
    const snapshot = structuredClone(version);
    const card = projectCard(version, ["d-1"]);
    assert.isNotNull(card);
    card.subjects[0]?.questions.push("Injected question");
    card.subjects.pop();

    expect(version).toStrictEqual(snapshot);
    expect(projectCard(version, ["d-1"])).toStrictEqual(
      expectedCard([labQuestion]),
    );
  });

  it.each([
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ])("denies version number %s", (versionNumber) => {
    expect(projectCard(makeVersion({ versionNumber }), [])).toBeNull();
  });

  describe.each([
    ["versionId", " ver-1"],
    ["ownerId", "owner-1 "],
    ["institutionId", " origin-inst "],
    ["centreId", " origin-centre"],
    ["caseCode", "case-A "],
    ["destinationId", " dest-alpha"],
    ["academicYear", " 2026-27"],
    ["period", "S1 "],
  ])("version field %s", (field, padded) => {
    it.each(["", "   ", padded])("denies identifier %j", (value) => {
      expect(projectCard(makeVersion({ [field]: value }), [])).toBeNull();
    });
  });

  it.each([
    { name: "version", args: [null, []] },
    { name: "selection", args: [makeVersion(), "d-1"] },
  ])("denies a malformed $name argument", ({ args }) => {
    expect(Reflect.apply(projectCard, undefined, args)).toBeNull();
  });

  it.each([
    ["title", 42],
    ["doubts", null],
    ["subjects", []],
  ])("denies malformed version field %s", (field, value) => {
    const version = makeVersion({ doubts: [] });
    Reflect.set(version, field, value);
    expect(projectCard(version, [])).toBeNull();
  });

  it.each([
    ["id", ""],
    ["id", " sub-1"],
    ["code", ""],
    ["code", "CS 101 "],
    ["title", "   "],
    ["creditsValue", ""],
    ["creditsSystem", "   "],
    ["quote", ""],
    ["quote", "   "],
    ["notes", 123],
  ])("denies subject field %s with value %j", (field, value) => {
    const subject = { ...firstSubject };
    Reflect.set(subject, field, value);
    expect(
      projectCard(makeVersion({ subjects: [subject], doubts: [] }), []),
    ).toBeNull();
  });

  it.each([
    "",
    "   ",
    "/guides/cs-101",
    "not-a-url",
    "javascript:alert(1)",
    "data:text/plain,quote",
    "file:///synthetic-fixtures/cs-101.txt",
    "ftp://catalog.example.test/cs-101",
    "https://user:pass@catalog.example.test/cs-101",
    ` ${firstCourse.sourceUrl} `,
  ])("denies source URL %j", (sourceUrl) => {
    const version = makeVersion({
      subjects: [{ ...firstSubject, sourceUrl }],
      doubts: [],
    });
    expect(projectCard(version, [])).toBeNull();
  });

  it.each([
    { id: firstSubject.id },
    { id: firstSubject.id.toUpperCase() },
    { code: firstSubject.code },
    { code: firstSubject.code.toLowerCase() },
  ])("denies duplicate subject identifier %j", (override) => {
    const version = makeVersion({
      subjects: [{ ...firstSubject }, { ...secondSubject, ...override }],
      doubts: [],
    });
    expect(projectCard(version, [])).toBeNull();
  });

  it.each(["d-1", "D-1"])("denies duplicate unselected doubt ID %j", (id) => {
    const version = makeVersion({
      doubts: [
        { id: "d-1", subjectId: "sub-1", text: labQuestion },
        { id, subjectId: "sub-2", text: languageQuestion },
      ],
    });
    expect(projectCard(version, [])).toBeNull();
  });

  it.each([
    { selection: ["d-1", "d-1"] },
    { selection: ["D-1"] },
    { selection: [" d-1 "] },
    { selection: ["d-foreign"] },
    { selection: ["d-1", "d-foreign"] },
    { selection: [""] },
    { selection: ["   "] },
    { selection: ["toString"] },
    { selection: ["constructor"] },
    { selection: ["__proto__"] },
  ])("denies invalid doubt selection $selection", ({ selection }) => {
    expect(projectCard(makeVersion(), selection)).toBeNull();
  });

  it.each([
    { field: "id", value: " d-1", selection: [] },
    { field: "subjectId", value: "sub-1 ", selection: [] },
    { field: "subjectId", value: "SUB-1", selection: [] },
    { field: "text", value: "   ", selection: [] },
    { field: "text", value: "   ", selection: ["d-1"] },
  ])(
    "denies doubt field $field with value '$value' and selection $selection",
    ({ field, value, selection }) => {
      const doubt = { id: "d-1", subjectId: "sub-1", text: labQuestion };
      const version = makeVersion({ doubts: [{ ...doubt, [field]: value }] });
      expect(projectCard(version, selection)).toBeNull();
    },
  );

  it.each([
    { selection: [] },
    { selection: ["d-1"] },
    { selection: ["d-orphan"] },
  ])(
    "denies a doubt linked to a missing subject with selection $selection",
    ({ selection }) => {
      const version = makeVersion({
        doubts: [
          { id: "d-1", subjectId: "sub-1", text: labQuestion },
          { id: "d-orphan", subjectId: "sub-missing", text: "Orphan question" },
        ],
      });
      expect(projectCard(version, selection)).toBeNull();
    },
  );
});

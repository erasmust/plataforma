import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints, sha256Hex } from "../../normalizer.ts";
import { jonkopingConnector } from "./jonkoping.ts";

const { extractionProfile, normalizer } = jonkopingConnector;
const heading = "Course syllabus";
const name = "Synthetic Networks";
const amount = "7,25 hp";
const title = `${name}, ${amount}`;
const marked = (text = title) => `<p class="huvudBenamning">${text}</p>`;
const plain = (text = title) => `<p>${text}</p>`;
const label = (text = name) =>
  `<h2>Identity</h2><dl><dt>Course title</dt><dd>${text}</dd></dl>`;
const translation = (text: string) => `<p lang="sv">${text}</p>`;

async function inspect(body: string, wrap = false, fieldHeading = heading) {
  const header = `<h1>${heading}</h1>${body}`;
  const html = `<!doctype html><html><body><main>${wrap ? `<section>${header}</section>` : header}
    <h2>Details</h2><p>Course code: SYN801</p>
    <h2>Content</h2><p>Synthetic graph traversal.</p></main></body></html>`;
  const input = {
    bytes: Buffer.from(html),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/syllabus",
  };
  const result = await extractDocument(input, extractionProfile);
  const projection = await normalizer.normalizeForCapture?.(input);
  if (!projection) throw new Error("Missing credit projection");
  const fingerprint = await computeFingerprints(input, normalizer);
  expect(fingerprint.fileSha256).toBe(sha256Hex(input.bytes));
  expect(fingerprint.normalizedTextSha256).toBe(sha256Hex(projection.text));
  expect(fingerprint.normalizerVersion).toBe(
    normalizer.version + (projection.partial ? "+partial" : ""),
  );
  const { qualityReport, document } = result;

  const root = parse(html);
  const quotes = result.fragments.filter(({ field }) => field === "credits");
  const sources = quotes.map(({ text, locator }) => {
    if (!locator.selector) throw new Error("Missing original credit selector");
    const node = root.querySelector(locator.selector);
    const local = node?.classList.contains("course-credits");
    const expectedHeading = node?.tagName === "DD" ? fieldHeading : heading;
    expect(locator.section).toBe(local ? null : expectedHeading);
    const section = document.sections.find(
      (s) => s.heading === expectedHeading,
    );
    const source = local ? node : section;
    expect(source?.text.slice(locator.startOffset, locator.endOffset)).toBe(
      text,
    );
    if (node?.tagName !== "H1") expect(node?.text).toContain(text);
    return node;
  });
  const reason = qualityReport.doubtfulFields.find(
    (d) => d.field === "credits",
  )?.reason;
  return {
    result,
    sources,
    projection,
    hash: fingerprint.normalizedTextSha256,
    evidence: {
      credits: result.fields.credits,
      review: qualityReport.needsReview,
      reason,
      partial: projection.partial,
      quotes: quotes.map(({ text }) => text),
    },
  };
}

function retained(raw = amount, ...other: string[]) {
  return {
    credits: { value: "7.25", system: "hp", raw },
    review: false,
    reason: undefined,
    partial: false,
    quotes: [raw, ...other],
  };
}

function withheld(reason?: string, ...quotes: string[]) {
  return {
    credits: null,
    review: true,
    reason,
    partial: reason === "unlocatable_evidence",
    quotes,
  };
}

describe("FU-04 · bilingual credit evidence", () => {
  const subtitle = "Nätverk: grundkurs, 9 högskolepoäng";
  const second = translation("Nätverk, 7,250 högskolepoäng");

  const credits = (value: string) =>
    `<dl><dt>Credits</dt><dd>${value}</dd></dl>`;
  const selected = (value: string) => `<p class="course-credits">${value}</p>`;

  it.each([credits, selected])(
    "keeps a field under its own heading only in the syllabus scope (%s)",
    async (field) => {
      const body = `<h2>Example</h2>${field("9 hp")}`;
      const local = await inspect(marked() + body, false, "Example");
      expect(local.evidence).toEqual(
        withheld("conflicting_values", amount, "9 hp"),
      );
      for (const [open, close] of [
        ["<aside>", "</aside>"],
        ["<section>", "</section>"],
        ['<div role="note">', "</div>"],
      ]) {
        const sample = `${open}${body}${close}`;
        const separate = await inspect(marked() + sample, false, "Example");
        expect(separate.evidence).toEqual(retained());
        expect(separate.hash).not.toBe(local.hash);
        expect((await inspect(plain() + sample)).evidence).toEqual(withheld());
        const scrubbed = await inspect(
          marked() +
            sample.replace(
              "9 hp",
              '9 hp<span class="examiner"> + 2 hp test@example.invalid</span>',
            ),
        );
        expect(scrubbed.evidence).toEqual(retained());
        expect(scrubbed.hash).toBe(separate.hash);
        expect(scrubbed.result.pii.totalRemoved).toBeGreaterThan(0);
      }
    },
  );

  it.each([credits, selected])(
    "does not extend an explicit field into another scope (%s)",
    async (field) => {
      for (const tail of ["+ 2 hp", "ECTS"]) {
        const observed = await inspect(
          `${marked()}${field(amount)}<aside>${plain(tail)}</aside>`,
        );
        expect(observed.evidence).toEqual(retained(amount, amount));
      }
    },
  );

  const inline = (value: string) => plain(`Credits: ${value}`);
  const standalone = [inline, credits, selected];
  const intact = "7,25 <span>hp</span>";
  const interrupted = [
    '7,25 <span role="note">hp</span>',
    '7,<span role="note">25</span> hp',
    '7,25 hp <span role="note">+ 2 hp</span>',
  ];

  it.each(standalone)(
    "retains independently cited credits and flags only the missing title (%s)",
    async (render) => {
      const neutral = await inspect(render(intact));
      expect(neutral.result.fields.title).toBeNull();
      expect(
        neutral.result.fragments.filter((f) => f.field === "title"),
      ).toEqual([]);
      expect(neutral.result.qualityReport.reasons).toEqual(["missing:title"]);
      expect(neutral.evidence).toEqual({ ...retained(), review: true });

      const titled = await inspect(marked(name) + render(intact));
      expect(titled.hash).not.toBe(neutral.hash);
      expect(
        titled.result.fragments
          .filter((f) => f.field === "title")
          .map((f) => f.text),
      ).toEqual([name]);
      expect(titled.evidence).toEqual(retained());

      for (const mixed of interrupted) {
        const observed = await inspect(render(mixed));
        expect(observed.evidence).toEqual(withheld("unlocatable_evidence"));
        if (render === selected) expect(observed.hash).not.toBe(neutral.hash);
        else if (!mixed.includes("+")) expect(observed.hash).toBe(neutral.hash);
      }
    },
  );

  it("requires the actual inline contributors of a credit to belong to its declaration", async () => {
    for (const render of [
      (value: string) => marked(`${name}, ${value}`),
      (value: string) => plain(`${name}, ${value}`) + label(),
      ...standalone,
    ]) {
      const prefix = standalone.includes(render) ? marked(name) : "";
      const neutral = await inspect(prefix + render(intact));
      expect(neutral.result.fields.title).toBe(name);
      expect(neutral.result.qualityReport.reasons).toEqual([]);
      expect(neutral.evidence).toEqual(retained());
      for (const mixed of interrupted) {
        const observed = await inspect(prefix + render(mixed));
        expect(observed.evidence).toEqual(withheld("unlocatable_evidence"));
        if (prefix) {
          expect(observed.result.fields.title).toBe(name);
          expect(observed.result.qualityReport.reasons).toEqual([
            "missing:credits",
            "doubtful:credits:unlocatable_evidence",
          ]);
        }
        // A single, explicit label already in the clean text has no appended
        // JSON evidence. Its fingerprint distinguishes damage via +partial.
        if (render !== credits && render !== inline) {
          expect(observed.hash).not.toBe(neutral.hash);
        } else {
          if (!mixed.includes("+")) expect(observed.hash).toBe(neutral.hash);
          const corroborated = await inspect(marked() + render(amount));
          expect(corroborated.evidence).toEqual(retained(amount, amount));
          const damaged = await inspect(marked() + render(mixed));
          expect(damaged.evidence).toEqual(withheld("unlocatable_evidence"));
          expect(damaged.hash).not.toBe(corroborated.hash);
        }
      }
    }
  });

  it("does not grant authority to a field or title entirely inside an inline note", async () => {
    for (const body of [
      selected('<span role="note">9 hp</span>'),
      marked(`<span role="note">${title}</span>`),
      plain('<span role="note">Credits: 9 hp</span>'),
      plain() + label(`<span role="note">${name}</span>`),
      '<dl><dt><span role="note">Credits</span></dt><dd>9 hp</dd></dl>',
    ]) {
      const observed = await inspect(body);
      expect(observed.evidence.credits).toBeNull();
      expect(observed.evidence.quotes).toEqual([]);
    }
  });

  it.each([
    ["+ 2 hp<br>+ 3 hp", "+ 2 hp\n+ 3 hp"],
    ["+<br>2 hp", "+\n2 hp"],
    ["2<br>hp", "2\nhp"],
    ["+ 2 hp</div><div>+ 3 hp", "+ 2 hp\n+ 3 hp"],
  ])(
    "quotes all adjacent operands before a sibling in %s",
    async (html, literal) => {
      const observed = await inspect(
        `${marked()}<div>${html}<p>Detail</p></div>`,
      );
      const quote = `${amount}\n${literal}`;
      expect(observed.evidence).toEqual(withheld("unparseable_credits", quote));
      expect(observed.projection.text).toContain(JSON.stringify([quote]));
    },
  );

  it("withholds every citation if cleanup removed an operator", async () => {
    const observed = await inspect(
      `${marked()}<div>+ 2 hp /<br>3 hp<p>Detail</p></div>`,
    );
    expect(observed.evidence).toEqual(withheld("unlocatable_evidence"));
  });

  it.each([credits, selected])(
    "keeps all operands within a field (%s)",
    async (field) => {
      const observed = await inspect(field(`${amount}<br>+ 2 hp<br>+ 3 hp`));
      expect(observed.evidence).toEqual(
        withheld("unparseable_credits", `${amount}\n+ 2 hp\n+ 3 hp`),
      );
    },
  );

  it("keeps the complete field when several operands end before sibling text", async () => {
    const quote = `${amount}\n+ 2 hp\n+ 3 hp`;
    const field = `<span class="course-credits">${amount}</span>`;
    const intact = await inspect(
      `<div><p>${field}<br>+ 2 hp<br>+ 3 hp</p><p>Detail</p></div>`,
    );
    expect(intact.evidence).toEqual(withheld("unparseable_credits", quote));
    for (const tail of ["+ ?", "+ 3", '<a href="/fixture">+ 3 hp</a>']) {
      const observed = await inspect(
        `${marked()}<div>+ 2 hp<br>${tail}<p>Detail</p></div>`,
      );
      expect(observed.evidence).toEqual(withheld("unlocatable_evidence"));
    }
    const unknown = await inspect(
      '<p><span class="course-credits">7,25</span><br>XYZ</p>',
    );
    expect(unknown.evidence.credits).toBeNull();
    expect(unknown.evidence.quotes).toEqual([]);
  });

  it("keeps a second syllabus heading inside an illustration outside the primary scope", async () => {
    const observed = await inspect(
      `${marked()}<aside><h2>${heading}</h2>${marked()}${credits("9 hp")}</aside>`,
    );
    expect(observed.evidence).toEqual(retained());
  });

  it("does not treat an isolated field or sign as the prefix of a real selector", async () => {
    for (const example of [plain("−"), `<h2>Example</h2>${selected("9 hp")}`]) {
      const observed = await inspect(
        `${marked()}<aside>${example}</aside>${selected(amount)}`,
      );
      expect(observed.evidence).toEqual(retained(amount, amount));
    }
    const adjacent = await inspect(
      `${marked()}${plain("−")}${selected(amount)}`,
    );
    expect(adjacent.evidence).toEqual(withheld("unlocatable_evidence"));
  });

  it("does not exclude a real sign or operand merely repeated by an inline note", async () => {
    for (const [part, field] of [
      ["−", plain("−") + selected(amount)],
      ["+ 2 hp", credits(amount) + plain("+ 2 hp")],
    ]) {
      const observed = await inspect(
        `<p>Some <span role="note">${part}</span></p>${field}`,
      );
      expect(observed.evidence).toEqual(withheld("unlocatable_evidence"));
    }
  });

  it("binds a labelled credit to its own table cells", async () => {
    const row = (value: string, level: string) =>
      `<table><tbody><tr><td>Credits</td><td>${value}</td><td>Level</td><td>${level}</td></tr></tbody></table>`;
    const detail = "Detail 42";
    const link = (text: string) => `<a href="/fixture">${text}</a>`;
    const linked = await inspect(marked() + row(amount, link(detail)));
    expect(linked.evidence).toEqual(retained(amount, amount));
    expect(linked.hash).toBe(
      (await inspect(marked() + row(amount, detail))).hash,
    );
    expect(
      (await inspect(marked() + row(link(amount), detail))).evidence,
    ).toEqual(withheld("unlocatable_evidence"));
  });

  it("checks links on the contributing lines of a mixed block", async () => {
    for (const [line, expected] of [
      ["Nätverk, 7,25 högskolepoäng", retained(amount, "7,25 högskolepoäng")],
      ["+ 2 hp", withheld("unparseable_credits", `${amount}\n+ 2 hp`)],
    ] as const) {
      const body = (detail: string) =>
        `${marked()}<div lang="sv">${line}<p>${detail}</p></div>`;
      const linked = await inspect(body('<a href="/fixture">Detail 42</a>'));
      expect(linked.evidence).toEqual(expected);
      expect(linked.hash).toBe((await inspect(body("Detail 42"))).hash);
      const disputed = await inspect(
        body("Detail 42").replace(
          line,
          line.replace("2", '<a href="/fixture">2</a>'),
        ),
      );
      expect(disputed.evidence).toEqual(withheld("unlocatable_evidence"));
    }
  });

  it("keeps explicit fields in scope without importing fields from a separate example", async () => {
    for (const field of [
      plain("Credits: 9 hp"),
      '<p class="course-credits">9 hp</p>',
    ]) {
      const local = await inspect(marked() + field);
      expect(local.evidence).toEqual(
        withheld("conflicting_values", amount, "9 hp"),
      );
      for (const element of ["aside", "section"]) {
        const separate = await inspect(
          `${marked()}<${element}>${field}</${element}>`,
        );
        expect(separate.evidence).toEqual(retained());
        expect(separate.hash).not.toBe(local.hash);
      }
    }
  });

  it("allows an enclosing section and ignores the language of a nested example", async () => {
    const body = `${marked()}<div lang="sv">${subtitle}<aside lang="en">${subtitle}</aside></div>`;
    const observed = await inspect(body, true);
    expect(observed.evidence).toEqual(
      withheld("conflicting_values", amount, "9 högskolepoäng"),
    );
    expect(observed.hash).toBe((await inspect(body)).hash);
  });

  it("does not mistake loose text for an identical line inside an illustration", async () => {
    for (const loose of ["+ 2 hp", "Nätverk, 9 högskolepoäng"]) {
      const observed = await inspect(
        `${marked()}${loose}<aside>${loose}</aside>`,
      );
      expect(observed.evidence).toEqual(withheld("unlocatable_evidence"));
    }
  });

  it("stops at the next heading inside a wrapper without losing earlier lines", async () => {
    const tail = "<h2>Other</h2><p>+ 2 hp</p>";
    for (const body of [
      `${marked()}<div>Detail${tail}</div>`,
      `${marked()}<section>${marked()}${label("Other")}</section>`,
    ]) {
      expect((await inspect(body)).evidence).toEqual(retained());
    }
    for (const body of [
      `${marked()}<div lang="sv">${plain(subtitle)}${tail}</div>`,
      `${marked()}<p><span lang="sv">${subtitle}</span><br>Some note.</p>`,
    ]) {
      expect((await inspect(body)).evidence).toEqual(
        withheld("conflicting_values", amount, "9 högskolepoäng"),
      );
    }
  });

  it("does not keep another declaration when a contiguous amount lacks a unit", async () => {
    for (const body of [
      `${marked()}${plain("Nätverk, 9")}<aside>högskolepoäng</aside>`,
      `${marked()}${translation("Nätverk, 9")}${plain("högskolepoäng")}`,
      `${marked(`${name}, 9`)}<h2>Allocation</h2><dl><dt>Credits</dt><dd>${amount}</dd></dl>`,
    ]) {
      expect((await inspect(body)).evidence).toEqual(
        withheld("unlocatable_evidence"),
      );
    }
  });

  it.each([
    "+ 2 hp",
    "<div>+ 2 hp<p>Detail</p></div>",
    "<div><strong>+</strong> 2 hp<p>Detail</p></div>",
    "+ 2 hp<section><p>Detail</p></section>",
  ])(
    "includes an adjacent operand before any later block in %s",
    async (tail) => {
      const observed = await inspect(marked() + tail);
      expect(observed.evidence).toEqual(
        withheld("unparseable_credits", `${amount}\n+ 2 hp`),
      );
      expect(observed.sources[0]?.tagName).toBe("H1");
    },
  );

  it("checks loose declarations without borrowing an adjacent unit", async () => {
    for (const tail of [
      "Nätverk, 9 högskolepoäng",
      "<div>Nätverk, 9 högskolepoäng<p>Detail</p></div>",
    ]) {
      expect((await inspect(marked() + tail)).evidence).toEqual(
        withheld("conflicting_values", amount, "9 högskolepoäng"),
      );
    }
    for (const unit of [
      "hp",
      "<div>hp<p>Detail</p></div>",
      "<section><p>hp</p></section>",
    ]) {
      expect((await inspect(marked(`${name}, 7,25`) + unit)).evidence).toEqual(
        withheld(),
      );
    }
  });

  it("uses the nearest language, including a replacement on a descendant", async () => {
    const local = await inspect(marked() + translation(subtitle));
    const unmarked = await inspect(marked() + plain(subtitle));
    expect(local.evidence).toEqual(
      withheld("conflicting_values", amount, "9 högskolepoäng"),
    );
    expect(unmarked.evidence).toEqual(retained());
    expect(local.hash).not.toBe(unmarked.hash);
    for (const text of [
      `<div lang="sv">${plain(subtitle)}</div>`,
      `<div lang="en"><div lang="sv-SE">${plain(subtitle)}</div></div>`,
      `<div lang="sv">${subtitle}<p>Detail</p></div>`,
      `<div lang="en"><p><span lang="sv">${subtitle}</span></p></div>`,
    ]) {
      const observed = await inspect(marked() + text);
      expect(observed.evidence).toEqual(local.evidence);
      if (!text.includes("Detail")) expect(observed.hash).toBe(local.hash);
    }
    for (const text of [
      `<div lang="en">${plain(subtitle)}</div>`,
      `<p lang="en">${subtitle}</p>`,
      `<p><span lang="en">${subtitle}</span></p>`,
      `<p lang="">${subtitle}</p>`,
    ]) {
      const observed = await inspect(`${marked()}<div lang="sv">${text}</div>`);
      expect(observed.evidence).toEqual(unmarked.evidence);
      expect(observed.hash).toBe(unmarked.hash);
    }
  });

  it.each([
    'section aria-label="Illustrative example"',
    "section",
    "article",
    'div role="note"',
  ])(
    "keeps a separate %s outside the title even if its language and units match",
    async (element) => {
      const wrap = (text: string) =>
        `<${element}>${text}</${element.split(" ")[0]}>`;
      const line = translation("Nätverk, 9 högskolepoäng");
      const separate = await inspect(marked() + wrap(line));
      expect(separate.evidence).toEqual(retained());
      expect(separate.hash).not.toBe((await inspect(marked() + line)).hash);
      const damaged = await inspect(
        marked() +
          wrap(
            translation(
              'Nätverk, 9 högskolepoäng<span class="examiner"> + 2 hp office@example.invalid</span>',
            ),
          ),
      );
      expect(damaged.evidence).toEqual(retained());
      expect(damaged.hash).toBe(separate.hash);
      expect(damaged.result.pii.totalRemoved).toBeGreaterThan(0);
    },
  );

  it("accepts a marked inline title only when it covers the entire line", async () => {
    const inline = `<span class="huvudBenamning">${title}</span>`;
    const actual = await inspect(plain(inline));
    expect(actual.evidence).toEqual(retained());
    expect(actual.sources[0]?.tagName).toBe("SPAN");
    expect(
      (await inspect(plain(`Prefix ${inline}`))).evidence.credits,
    ).toBeNull();
    expect(
      (await inspect(plain(`${inline} + 2 hp`))).evidence.credits,
    ).toBeNull();
  });

  it("compares every adjacent declaration up to independent prose", async () => {
    const prefix = marked() + second;
    const third = await inspect(
      `${prefix}<div lang="sv">${plain(subtitle)}</div>`,
    );
    expect(third.evidence).toEqual(
      withheld(
        "conflicting_values",
        amount,
        "7,250 högskolepoäng",
        "9 högskolepoäng",
      ),
    );
    expect(third.projection.text).toContain(
      JSON.stringify(third.evidence.quotes),
    );
    const same = await inspect(prefix + plain(title));
    expect(same.evidence).toEqual(
      retained(amount, "7,250 högskolepoäng", amount),
    );
    expect((await inspect(`${prefix}${plain(title)}+ 2 hp`)).evidence).toEqual(
      withheld(
        "unparseable_credits",
        amount,
        "7,250 högskolepoäng",
        `${amount}\n+ 2 hp`,
      ),
    );
    for (const tail of [
      plain("Notes follow.") + translation(subtitle),
      `<section>${translation(subtitle)}</section>`,
    ]) {
      expect((await inspect(prefix + tail)).evidence).toEqual(
        retained(amount, "7,250 högskolepoäng"),
      );
    }
    for (const tail of [
      translation("Nätverk, 9"),
      plain(`${name}, 9`),
      translation('Nätverk, <a href="/fixture">9</a> högskolepoäng'),
    ]) {
      expect((await inspect(prefix + tail)).evidence).toEqual(
        withheld("unlocatable_evidence"),
      );
    }
  });

  it("protects the third line while keeping staff-only changes out of the hash", async () => {
    const prefix = marked() + second;
    const intact = await inspect(prefix + translation(subtitle));
    const staff = (part: string) =>
      `<span class="examiner">${part}@example.invalid</span>`;
    const damaged = (part: string) =>
      inspect(
        prefix +
          translation(
            `${subtitle}<span class="examiner"> + 2 hp ${part}@example.invalid</span>`,
          ),
      );
    const first = await damaged("first");
    const last = await damaged("last");
    for (const observed of [first, last]) {
      expect(observed.evidence).toEqual(withheld("unlocatable_evidence"));
      expect(observed.result.pii.totalRemoved).toBeGreaterThan(0);
      expect(
        observed.projection.text + JSON.stringify(observed.result.fragments),
      ).not.toMatch(/example\.invalid|\+ 2/);
      expect(observed.hash).not.toBe(intact.hash);
    }
    expect(first.hash).toBe(last.hash);
    for (const part of ["first", "last"]) {
      const separate = await inspect(
        prefix + translation(subtitle) + staff(part),
      );
      expect(separate.evidence).toEqual(intact.evidence);
      expect(separate.hash).toBe(intact.hash);
    }
  });

  it.each([
    [
      "9 högskolepoäng",
      withheld("conflicting_values", amount, "9 högskolepoäng"),
    ],
    ["-9 högskolepoäng", withheld("non_positive_credits")],
    ["9 ECTS", withheld("unlocatable_evidence")],
    ["7,250 högskolepoäng", retained(amount, "7,250 högskolepoäng")],
  ] as const)(
    "checks a translated subtitle with %s",
    async (suffix, expected) => {
      const text = `Syntetiska nätverk: grundkurs, ${suffix}`;
      const observed = await inspect(marked() + translation(text));
      expect(observed.evidence).toEqual(expected);
    },
  );

  it.each(["9", "7,25"])(
    "distinguishes an illustration from a translation of %s hp",
    async (value) => {
      const raw = `${value} högskolepoäng`;
      const text = `Syntetiska nätverk, ${raw}`;
      const illustration = await inspect(
        marked() +
          `<aside lang="en" aria-label="Illustrative example">${plain(text)}</aside>`,
      );
      const adjacent = await inspect(marked() + translation(text));
      expect(illustration.evidence).toEqual(retained());
      expect(adjacent.evidence).toEqual(
        value === "9"
          ? withheld("conflicting_values", amount, raw)
          : retained(amount, raw),
      );
      expect(adjacent.sources[1]?.tagName).toBe("H1");
      expect(adjacent.hash).not.toBe(illustration.hash);
      expect(adjacent.projection.text).toContain(JSON.stringify([amount, raw]));
    },
  );

  it("binds the selector to the first occurrence even when the literal recurs", async () => {
    const example =
      plain("Independent illustration follows.") +
      `<blockquote>${title}</blockquote>`;
    const actual = await inspect(marked() + example);
    expect(actual.evidence).toEqual(retained());
    expect(actual.sources[0]?.getAttribute("class")).toBe("huvudBenamning");
    expect((await inspect(plain() + example + marked())).evidence).toEqual(
      withheld("unlocatable_evidence"),
    );
    expect((await inspect(title + marked())).evidence.credits).toBeNull();
  });

  it("keeps internal commas without swallowing an operand or a decimal comma", async () => {
    const subject = `${name}, Level II`;
    const actual = await inspect(marked(`${subject}, ${amount}`));
    expect(actual.evidence).toEqual(retained());
    expect(
      actual.result.fragments.find((f) => f.field === "credits")?.locator
        .startOffset,
    ).toBe(subject.length + 2);
    for (const raw of ["7,25 / 9 hp", "7,25 hp, 9 hp", "7, 9 hp", "−7,25 hp"]) {
      expect(
        (await inspect(marked(`${subject}, ${raw}`))).evidence.credits,
      ).toBeNull();
    }
  });

  it("compares the identical adjacent title with or without a separate label", async () => {
    for (const suffix of ["", label()]) {
      const actual = await inspect(
        marked() + plain(`${name}, 9 ECTS`) + suffix,
      );
      expect(actual.evidence).toEqual(
        withheld("conflicting_values", amount, "9 ECTS"),
      );
      expect(actual.projection.text).toContain(
        JSON.stringify([amount, "9 ECTS"]),
      );
    }
  });

  it("scopes numeric links to the source of each declaration", async () => {
    const later =
      '<h2>Illustration</h2><p><a href="/fixture">Exercise 25</a></p>';
    for (const body of [
      marked(),
      plain() + label(),
      marked() + translation("Nätverk, 7,25 högskolepoäng"),
      marked() + plain("+ 2 hp"),
    ]) {
      expect((await inspect(body + later)).evidence).toEqual(
        (await inspect(body)).evidence,
      );
    }
    const link = '<a href="tel:725">7,25</a>';
    for (const body of [
      marked(`${name}, ${link} hp`),
      marked() + translation(`Nätverk, ${link} högskolepoäng`),
      marked() + plain(`+ ${link} hp`),
    ]) {
      expect((await inspect(body)).evidence).toEqual(
        withheld("unlocatable_evidence"),
      );
    }
  });

  it("checks a marked translation next to the primary paragraph and within it", async () => {
    const text = "Nätverk: grundkurs, 9 högskolepoäng";
    for (const body of [
      `${marked()}<span lang="sv">${text}</span>`,
      `${marked()}<p><span lang="sv">${text}</span></p>`,
      `${marked()}<div><span lang="sv">${text}</span></div>`,
      marked(`${title}<br>Nätverk, 9 högskolepoäng`),
    ]) {
      expect((await inspect(body)).evidence).toEqual(
        withheld("conflicting_values", amount, "9 högskolepoäng"),
      );
    }
  });

  it.each([true, false])(
    "requires the unit to belong to the same title block (marked=%s)",
    async (selected) => {
      const block = selected ? marked : plain;
      const suffix = selected ? "" : label();
      const part = `${name}, 7,25`;
      const inside = await inspect(block(`${part}<br>hp`) + suffix);
      expect(inside.evidence).toEqual(retained("7,25\nhp"));
      for (const outside of [
        '<aside aria-label="Glossary"><p>hp</p></aside>',
        "<p>hp</p>",
        "<blockquote>hp</blockquote>",
      ]) {
        const separate = await inspect(block(part) + outside + suffix);
        expect(separate.evidence).toEqual(withheld());
        expect(separate.hash).not.toBe(inside.hash);
      }
      expect(
        (await inspect(block(`${title}<br>CP`) + suffix)).evidence,
      ).toEqual(withheld("unparseable_credits", `${amount}\nCP`));
    },
  );

  it("stops at independent prose and preserves doubt for an adjacent expression", async () => {
    for (const tail of [
      plain("Example: Other, 9 hp"),
      plain("A note about the course"),
      plain("2024-2025 academic year"),
      `${plain("Examples below.")}<div lang="en"><span lang="en">Example</span></div>`,
      plain("Valid From: February 08, 2031") +
        translation("Nätverk, 9 högskolepoäng"),
      "<aside><p>+ 2 hp</p></aside>",
    ]) {
      expect((await inspect(marked() + tail)).evidence).toEqual(retained());
    }
    expect((await inspect(marked() + plain("+ 2 hp"))).evidence).toEqual(
      withheld("unparseable_credits", `${amount}\n+ 2 hp`),
    );
    expect(
      (await inspect(marked() + translation("Nätverk, 9 hp"))).evidence,
    ).toEqual(withheld("unlocatable_evidence"));
    const continued =
      translation("Nätverk, 7,25 högskolepoäng") + plain("+ 2 hp");
    expect((await inspect(marked() + continued)).evidence).toEqual(
      withheld("unparseable_credits", amount, "7,25 högskolepoäng\n+ 2 hp"),
    );
  });

  it("keeps an independent illustration outside the protected credit lines", async () => {
    const example = (extra: string) =>
      `<aside>${plain(`Nätverk, 9 högskolepoäng${extra}`)}</aside>`;
    const original = await inspect(marked() + example(""));
    const scrubbed = await inspect(
      marked() +
        example('<span class="examiner"> + 2 hp sample@example.invalid</span>'),
    );
    expect(scrubbed.evidence).toEqual(retained());
    expect(scrubbed.result.pii.totalRemoved).toBeGreaterThan(0);
    expect(scrubbed.hash).toBe(original.hash);
  });

  it("does not use a title or a unit inside an independent nested block", async () => {
    for (const body of [
      `<aside>${plain()}</aside>${label()}`,
      `${plain()}<aside>${label()}</aside>`,
      `<div class="huvudBenamning">${name}, 7,25<aside><p>hp</p></aside></div>`,
      `<div class="huvudBenamning"><p>${name}, 7,25</p><p>hp</p></div>`,
    ]) {
      const observed = await inspect(body);
      expect(observed.evidence.credits).toBeNull();
      expect(observed.evidence.quotes).toEqual([]);
    }
  });

  it("checks a continuation of a translated title even when its unit wraps", async () => {
    const text = "Nätverk: grundkurs, 9<br>högskolepoäng";
    const intact = await inspect(marked() + translation(text));
    expect(intact.evidence).toEqual(
      withheld("conflicting_values", amount, "9\nhögskolepoäng"),
    );
    const removed = await inspect(
      marked() +
        translation(
          `${text}<span class="examiner"> + 2 hp sample@example.invalid</span>`,
        ),
    );
    expect(removed.evidence).toEqual(withheld("unlocatable_evidence"));
    expect(removed.projection.text).not.toMatch(/example\.invalid|\+ 2/);
  });

  it("keeps a removed translated operand out of the quotes and fingerprints", async () => {
    const clean = await inspect(
      marked() + translation("Nätverk: grundkurs, 7,25 högskolepoäng"),
    );
    const removed = await inspect(
      marked() +
        translation(
          'Nätverk: grundkurs, 7,25 högskolepoäng<span class="examiner"> + 2 hp sample@example.invalid</span>',
        ),
    );
    expect(removed.evidence).toEqual(withheld("unlocatable_evidence"));
    expect(removed.result.pii.totalRemoved).toBeGreaterThan(0);
    expect(removed.projection.text).not.toMatch(/example\.invalid|\+ 2/);
    expect(JSON.stringify(removed.result.fragments)).not.toMatch(
      /example\.invalid|\+ 2/,
    );
    expect(removed.hash).not.toBe(clean.hash);
  });
});

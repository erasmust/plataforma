import { parse } from "node-html-parser";
import { parse as parseHtml, serialize } from "parse5";
import { describe, expect, it, vi } from "vitest";
import { extractCapture } from "../../extraction/service.ts";
import { capture } from "../../schema.ts";
import { aghExtractionProfile } from "./sylabus-pl.ts";

const creditCell = (
  value: string,
) => `<td style="width: 15%; vertical-align:top;">
  <div class="row_header">Number of ECTS credits</div>
  <div>
      ${value}
  </div>
</td>`;

const summary = (value: string) => `<tr>
  <td style="width: 25%; vertical-align:top;"><div class="row_header">Semester</div><div>
     Winter semester
  </div></td>
  <td style="width: 60%; vertical-align:top;">
    <div class="row_header">Method of verification of the learning outcomes</div><div>Exam</div>
    <div class="row_header pt-3">
        Activities and hours
    </div>
    <div>Lectures:
        28 <br/> Auditorium classes:
        28 <br/> </div>
  </td>
  ${creditCell(value)}
</tr>`;

async function extract(rows: string) {
  const html = `<html><body><main><h1>Synthetic guide</h1>
    <p>Course code: SYN01</p><table>${rows}</table>
    <h2>Program content</h2><p>Graph traversal.</p></main></body></html>`;
  const cap = {
    id: "synthetic",
    sourceId: "fixture",
    fileKey: "guide.html",
    status: "downloaded",
    contentType: "text/html; charset=utf-8",
  };
  // Only storage is simulated. Return the rows submitted by extractCapture.
  const executor = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => (table === capture ? [cap] : []),
          orderBy: () => ({ limit: () => [] }),
        }),
      }),
    }),
    transaction: (run: (tx: unknown) => unknown) => run(executor),
    execute: vi.fn(),
    insert: () => ({
      values: (rows: object) => ({
        returning: () =>
          Array.isArray(rows) ? rows : [{ id: "row", ...rows }],
      }),
    }),
  };
  const { extraction, fragments, output } = await extractCapture(
    {
      captureId: cap.id,
      profile: aghExtractionProfile,
      files: {
        get: async () => Buffer.from(html),
        put: vi.fn(),
        exists: vi.fn(),
      },
    },
    executor as unknown as Parameters<typeof extractCapture>[1],
  );
  return {
    html,
    credits: extraction.extractedFields.credits,
    period: extraction.extractedFields.period,
    quotes: fragments.filter((f) => f.field === "credits"),
    ...extraction.qualityReport,
    sections: output.document.sections,
  };
}

describe("I1-11 · AGH credits in a summary table", () => {
  it.each(["5", "5 ECTS"])(
    "cites only the declared %s beside hours",
    async (raw) => {
      const result = await extract(summary(raw));
      expect(result.reasons).toEqual([]);
      expect(result.needsReview).toBe(false);
      expect(result.period).toBe("Winter semester");
      expect(result.credits).toEqual({ value: "5", system: "ECTS", raw });
      expect(result.quotes.map((q) => q.text)).toEqual([raw]);
      for (const { locator, text } of result.quotes) {
        const { selector, section, startOffset, endOffset } = locator;
        const source = result.sections.find((s) => s.heading === section);
        expect(source?.text.slice(startOffset, endOffset)).toBe(text);
        const root = parse(serialize(parseHtml(result.html)));
        const cells = root.querySelectorAll(selector ?? "");
        expect(cells).toHaveLength(1);
        expect(cells[0]).toBe(root.querySelector("td:nth-child(3)"));
        expect(cells[0]?.lastElementChild?.text.trim()).toBe(text);
      }
    },
  );

  it.each([
    ["empty value", summary("")],
    ["hours under the label", summary("Lectures: 28")],
    ["value in another row", `${summary("")}<tr><td>5</td></tr>`],
    ["hours in another cell", `<tr>${creditCell("")}<td>28</td></tr>`],
  ])("abstains for %s", async (_, rows) => {
    const result = await extract(rows);
    expect(result.credits).toBeNull();
    expect(result.quotes).toEqual([]);
    expect(result.needsReview).toBe(true);
  });

  it("keeps unrelated label and value cells in a mixed row", async () => {
    const result = await extract(`<tr>
      <td><div class="row_header">Semester</div></td><td>Winter semester</td>
      ${creditCell("")}<td>28</td></tr>`);
    expect(result.period).toBe("Winter semester");
    expect(result.credits).toBeNull();
    expect(result.quotes).toEqual([]);
  });

  it("reports both conflicting declarations without choosing one", async () => {
    const result = await extract(summary("5") + summary("6"));
    expect(result.credits).toBeNull();
    expect(result.reasons).toContain("doubtful:credits:conflicting_values");
    expect(result.quotes.map((q) => q.text)).toEqual(["5", "6"]);
  });
});

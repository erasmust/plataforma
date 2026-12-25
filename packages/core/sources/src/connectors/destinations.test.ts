import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { buildSyntheticPdf } from "../extraction/test-pdf.ts";
import { politeHttpRequest } from "../http-polite.ts";
import { computeFingerprints } from "../normalizer.ts";
import { HostRateLimiter } from "../rate-limiter.ts";
import { RobotsCache } from "../robots.ts";
import {
  assertSafeFetchTarget,
  BlockedFetchHostError,
  isHostBlocked,
} from "../url-safety.ts";
import { mergeBlockedHosts } from "./configurable.ts";
import {
  AGH_CONNECTOR_ID,
  aghConnector,
  aghExtractionProfile,
  BERGEN_MIN_INTERVAL_SECONDS,
  bergenExtractionProfile,
  brnoFitConnector,
  brnoFitExtractionProfile,
  buildBergenCourseUrl,
  buildBrnoFitListingUrl,
  decodeSitemapBytes,
  hasPazmanyLanguageUncertainty,
  JONKOPING_CREDIT_SYSTEM,
  jonkopingExtractionProfile,
  LODZ_CONNECTOR_ID,
  lodzConnector,
  lodzExtractionProfile,
  PAZMANY_PII_DIRECTORY_PAGES,
  POLIMI_BLOCKED_HOSTS,
  POLIMI_CREDIT_SYSTEM,
  parseBergenCourseUrl,
  parseBergenListingHtml,
  parseBergenSemesterCode,
  parseBrnoFitListingHtml,
  parseJonkopingEditionHtml,
  parseJonkopingSitemapXml,
  parsePazmanyLandingHtml,
  parsePolimiManifestoHtml,
  parseSylabusPlPlanHtml,
  parseTuDresdenErasmusListPdf,
  parseTuDresdenIncomingHtml,
  pazmanyExtractionProfile,
  polimiExtractionProfile,
  polimiHtmlNormalizer,
  tuDresdenExtractionProfile,
} from "./destinations/index.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);

function allExtractedText(
  result: Awaited<ReturnType<typeof extractDocument>>,
): string {
  return JSON.stringify({
    fields: result.fields,
    fragments: result.fragments.map((f) => f.text),
    sections: result.document.sections.map(
      (s) => `${s.heading ?? ""} ${s.text}`,
    ),
  });
}

describe("blockedHosts fail-closed enforcement (FU-09 / url-safety)", () => {
  it("matches exact hostnames, subdomains, trailing dots and mixed case", () => {
    expect(isHostBlocked("www4.ceda.polimi.it", POLIMI_BLOCKED_HOSTS)).toBe(
      true,
    );
    expect(
      isHostBlocked(
        "https://WWW4.CEDA.POLIMI.IT./legacy",
        POLIMI_BLOCKED_HOSTS,
      ),
    ).toBe(true);
    expect(isHostBlocked("sub.www4.ceda.polimi.it", POLIMI_BLOCKED_HOSTS)).toBe(
      true,
    );
    expect(
      isHostBlocked("onlineservices.polimi.it", POLIMI_BLOCKED_HOSTS),
    ).toBe(false);
    expect(isHostBlocked("aunicalogin.polimi.it", POLIMI_BLOCKED_HOSTS)).toBe(
      false,
    );
  });

  it("rejects blocked hosts even when allowPrivateAddresses is true", async () => {
    await expect(
      assertSafeFetchTarget(
        new URL("https://www4.ceda.polimi.it/manifesti/legacy"),
        {
          allowPrivateAddresses: true,
          blockedHosts: POLIMI_BLOCKED_HOSTS,
        },
      ),
    ).rejects.toBeInstanceOf(BlockedFetchHostError);
  });

  it("blocks direct requests AND redirects to www4.ceda.polimi.it without ever contacting it", async () => {
    const contactedUrls: string[] = [];
    let clock = 1_000_000;
    const now = () => clock;
    const sleep = async (ms: number) => {
      clock += ms;
    };

    const fakeFetch = async (
      input: string | URL | Request,
    ): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      contactedUrls.push(url);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nCrawl-delay: 5\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (url.includes("/redirect-to-legacy")) {
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://www4.ceda.polimi.it/schedaincarico/old.do",
          },
        });
      }
      return new Response("ok", { status: 200 });
    };

    // 1. Direct blocked target -> zero network calls.
    const direct = await politeHttpRequest({
      url: "https://www4.ceda.polimi.it/manifesti/old.do",
      blockedHosts: POLIMI_BLOCKED_HOSTS,
      allowPrivateAddresses: true,
      fetchFn: fakeFetch,
      robotsCache: new RobotsCache({ now }),
      rateLimiter: new HostRateLimiter({ now, sleep }),
      now,
      sleep,
    });
    expect(direct).toEqual({
      outcome: "failed",
      httpStatus: null,
      errorCode: "BLOCKED_HOST",
    });
    expect(contactedUrls).toEqual([]);

    // 2. Redirect to blocked host -> aborts before contacting www4.ceda.polimi.it.
    const redirected = await politeHttpRequest({
      url: "https://onlineservices.polimi.it/redirect-to-legacy",
      blockedHosts: POLIMI_BLOCKED_HOSTS,
      allowPrivateAddresses: true,
      fetchFn: fakeFetch,
      robotsCache: new RobotsCache({ now }),
      rateLimiter: new HostRateLimiter({ now, sleep }),
      now,
      sleep,
    });
    expect(redirected).toEqual({
      outcome: "failed",
      httpStatus: null,
      errorCode: "BLOCKED_HOST",
    });
    expect(contactedUrls.some((u) => u.includes("www4.ceda.polimi.it"))).toBe(
      false,
    );
  });

  it("merges blockedHosts immutably without letting callers remove connector rules", () => {
    const merged = mergeBlockedHosts(POLIMI_BLOCKED_HOSTS, [
      "extra.blocked.example",
      "WWW4.CEDA.POLIMI.IT",
    ]);
    expect(merged).toEqual(["www4.ceda.polimi.it", "extra.blocked.example"]);
  });
});

describe("FU-03 · Brno FIT connector (brno-fit-html)", () => {
  it("parses listing HTML and strips guarantor, coordinator, lecturer, instructor, person URLs and entire Schedule table", async () => {
    expect(
      buildBrnoFitListingUrl({
        year: "2026-27",
        type: "Bc",
        englishOnly: true,
      }),
    ).toBe("https://www.fit.vut.cz/study/courses/.en?year=2026&type=Bc&eng=1");

    const listing = parseBrnoFitListingHtml(`
      <table>
        <tr><th>Code</th><th>Title</th><th>Semester</th><th>Credits</th></tr>
        <tr>
          <td>IALe</td>
          <td><a href="/study/course/268338/.en">Algorithms</a></td>
          <td>Winter</td>
          <td>5</td>
        </tr>
      </table>
    `);
    expect(listing).toEqual([
      {
        code: "IALe",
        title: "Algorithms",
        semester: "Winter",
        credits: "5",
        guideUrl: "https://www.fit.vut.cz/study/course/268338/.en",
      },
    ]);

    const html = `<!doctype html><html><body><main>
      <h1>Algorithms</h1>
      <table>
        <tr><th>Abbreviation</th><td>IALe</td></tr>
        <tr><th>Credits</th><td>5 credits</td></tr>
        <tr><th>Semester</th><td>Winter</td></tr>
        <tr><th>Language of instruction</th><td>English</td></tr>
        <tr><th>Course Guarantor</th><td><a href="https://www.fit.vut.cz/person/12345/.en">Prof. Ficticio Guarantor</a></td></tr>
        <tr><th>Course Coordinator</th><td>Dr. Ficticio Coordinator</td></tr>
        <tr><th>Lecturer</th><td>Ing. Ficticio Lecturer</td></tr>
        <tr><th>Instructor</th><td>Mgr. Ficticio Instructor</td></tr>
      </table>
      <h2>Learning objectives</h2>
      <p>Design and analyze deterministic algorithms and abstract data types.</p>
      <h2>Syllabus</h2>
      <p>Linked lists, trees, hash tables, sorting and graph traversal.</p>
      <h2>Schedule</h2>
      <table class="schedule">
        <tr><th>Day</th><th>Room</th><th>Info</th></tr>
        <tr><td>Mon</td><td>D105</td><td>SurnameHiddenNovak</td></tr>
      </table>
    </main></body></html>`;

    const extracted = await extractDocument(
      { bytes: utf8(html), contentType: "text/html; charset=utf-8" },
      brnoFitExtractionProfile,
    );

    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.fields.code).toBe("IALe");
    expect(extracted.fields.title).toBe("Algorithms");
    expect(extracted.fields.credits).toEqual({
      value: "5",
      system: "ECTS",
      raw: "5 credits",
    });
    expect(extracted.fields.period).toBe("Winter");
    expect(extracted.fields.languages).toEqual(["English"]);
    expect(extracted.fields.learningOutcomes).toContain("abstract data types");
    expect(extracted.fields.contents).toContain("hash tables");
    expect(extracted.pii.totalRemoved).toBeGreaterThanOrEqual(5);

    const serialized = allExtractedText(extracted);
    expect(serialized).not.toContain("Guarantor");
    expect(serialized).not.toContain("Coordinator");
    expect(serialized).not.toContain("Lecturer");
    expect(serialized).not.toContain("Instructor");
    expect(serialized).not.toContain("SurnameHiddenNovak");
    expect(serialized).not.toContain("/person/12345");
  });

  it("parses live Brno FIT single-letter semester tokens (W/S) without confusing completion codes (Cr/Ex) with course abbreviations", async () => {
    const liveListing = parseBrnoFitListingHtml(`
      <table>
        <tr>
          <td><a href="/study/course/302516/.en">Database Systems (in English)</a></td>
          <td>IDSe</td>
          <td>S</td>
          <td>5</td>
          <td>Cr+Ex</td>
          <td>UIFS</td>
        </tr>
        <tr>
          <td><a href="/study/course/302454/.en">Information System Security</a></td>
          <td>BIS</td>
          <td>W</td>
          <td>5</td>
          <td>Cr</td>
          <td>UITS</td>
        </tr>
      </table>
    `);
    expect(liveListing).toEqual([
      {
        code: "IDSe",
        title: "Database Systems (in English)",
        semester: "S",
        credits: "5",
        guideUrl: "https://www.fit.vut.cz/study/course/302516/.en",
      },
      {
        code: "BIS",
        title: "Information System Security",
        semester: "W",
        credits: "5",
        guideUrl: "https://www.fit.vut.cz/study/course/302454/.en",
      },
    ]);

    const lectureHtml = `<!doctype html><html><body><main>
      <h1>Database Systems (in English)</h1>
      <table>
        <tr><th>Abbreviation</th><td>IDSe</td></tr>
        <tr><th>Credits</th><td>5</td></tr>
        <tr><th>Time span</th><td>Summer</td></tr>
        <tr><th>Language of instruction</th><td>English</td></tr>
      </table>
      <h2>Objectives</h2>
      <p>Design conceptual and relational database schemas.</p>
      <h2>Content of lectures</h2>
      <p>ER modeling, relational algebra, normalization and SQL.</p>
    </main></body></html>`;

    const extracted = await extractDocument(
      { bytes: utf8(lectureHtml), contentType: "text/html; charset=utf-8" },
      brnoFitExtractionProfile,
    );
    expect(extracted.fields.learningOutcomes).toContain("conceptual");
    expect(extracted.fields.contents).toContain("normalization");
  });

  it("handles live Brno FIT digit-leading abbreviations, .b-detail__annot-item metadata, and multi-line .b-detail__subtitle PII blocks", async () => {
    const liveListing = parseBrnoFitListingHtml(`
      <table>
        <tr><th>Title</th><th>Abbrv</th><th>Sem</th><th>Cred</th><th>Compl</th><th>Dept</th></tr>
        <tr>
          <td><a href="/study/course/300426/.en?type=Bc&amp;eng=1">Synthetic Language B2-1</a></td>
          <td>0A7</td>
          <td>W</td>
          <td>2</td>
          <td>Cr</td>
          <td>SYN</td>
        </tr>
        <tr>
          <td><a href="/study/course/302504/.en?type=Bc&amp;eng=1">Algorithms (Synthetic)</a></td>
          <td>IALe</td>
          <td>S</td>
          <td>5</td>
          <td>Cr+Ex</td>
          <td>SYN</td>
        </tr>
      </table>
    `);
    expect(liveListing).toEqual([
      {
        code: "0A7",
        title: "Synthetic Language B2-1",
        semester: "W",
        credits: "2",
        guideUrl:
          "https://www.fit.vut.cz/study/course/300426/.en?type=Bc&eng=1",
      },
      {
        code: "IALe",
        title: "Algorithms (Synthetic)",
        semester: "S",
        credits: "5",
        guideUrl:
          "https://www.fit.vut.cz/study/course/302504/.en?type=Bc&eng=1",
      },
    ]);

    const liveCardHtml = `<!doctype html><html><body><main>
      <div class="b-detail">
        <div class="b-detail__head">
          <h1 class="b-detail__title">Algorithms (Synthetic)</h1>
        </div>
        <div class="b-detail__summary">
          <p class="b-detail__annot">
            <span class="b-detail__annot-item font-bold">IALe</span>
            <span class="b-detail__annot-item font-bold">Acad. year 2026/2027</span>
            <span class="b-detail__annot-item font-bold">Summer semester</span>
            <span class="b-detail__annot-item font-bold">5 credits</span>
          </p>
          <div class="b-detail__abstract">Synthetic overview of fundamental data structures.</div>
        </div>
        <div class="b-detail__body">
          <div class="grid__cell"><p class="b-detail__subtitle fz-md">Course Guarantor</p></div>
          <div class="grid__cell"><div class="b-detail__content"><a href="/person/9901/.en">Guarantor Synthetic, Ing., Ph.D.</a></div></div>
          <div class="grid__cell"><p class="b-detail__subtitle fz-md">Language of instruction</p></div>
          <div class="grid__cell"><div class="b-detail__content">English</div></div>
          <div class="grid__cell"><p class="b-detail__subtitle fz-md">Time span</p></div>
          <div class="grid__cell"><div class="b-detail__content">39 hrs lectures<br/>13 hrs projects</div></div>
          <div class="grid__cell"><p class="b-detail__subtitle fz-md">Lecturer</p></div>
          <div class="grid__cell"><div class="b-detail__content"><p>Lecturer Alpha, Ing.</p><p>Lecturer Beta, prof. Ing.</p><p>Lecturer Gamma, Dr.</p></div></div>
          <div class="grid__cell"><p class="b-detail__subtitle fz-md">Instructor</p></div>
          <div class="grid__cell"><div class="b-detail__content"><p>Instructor Delta, Mgr.</p></div></div>
          <div class="grid__cell"><p class="b-detail__subtitle font-secondary">Learning objectives</p></div>
          <div class="grid__cell"><div class="b-detail__content">Analyze correctness and complexity of graph algorithms.</div></div>
          <div class="grid__cell"><p class="b-detail__subtitle font-secondary">Syllabus of lectures</p></div>
          <div class="grid__cell"><div class="b-detail__content">Balanced search trees, dynamic programming and shortest paths.</div></div>
          <div class="grid__cell"><p class="b-detail__subtitle font-secondary">Schedule</p></div>
          <div class="grid__cell"><div class="b-detail__content"><table id="schedule"><tr><th>Day</th><th>Info</th></tr><tr><td>Wed</td><td>HiddenScheduleSurname</td></tr></table></div></div>
        </div>
      </div>
    </main></body></html>`;

    const extracted = await extractDocument(
      { bytes: utf8(liveCardHtml), contentType: "text/html; charset=utf-8" },
      brnoFitExtractionProfile,
    );
    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.qualityReport.missingFields).toEqual([]);
    expect(extracted.fields.code).toBe("IALe");
    expect(extracted.fields.title).toBe("Algorithms (Synthetic)");
    expect(extracted.fields.credits).toEqual({
      value: "5",
      system: "ECTS",
      raw: "5 credits",
    });
    expect(extracted.fields.period).toBe("Summer semester");
    expect(extracted.fields.languages).toEqual(["English"]);
    expect(extracted.fields.learningOutcomes).toContain("graph algorithms");
    expect(extracted.fields.contents).toContain("dynamic programming");

    const serialized = allExtractedText(extracted);
    for (const forbidden of [
      "Guarantor Synthetic",
      "Lecturer Alpha",
      "Lecturer Beta",
      "Lecturer Gamma",
      "Instructor Delta",
      "HiddenScheduleSurname",
      "/person/9901",
      "Schedule",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it.each([
    "English if requested",
    "English on request",
    "English upon request",
    "English if required",
    "English, if necessary",
    "English at request",
  ])(
    "flags conditional language declaration %j for review without asserting it",
    async (rawLanguage) => {
      const html = `<html><body><main>
        <h1>Synthetic Algorithms</h1>
        <table>
          <tr><th>Abbreviation</th><td>IALe</td></tr>
          <tr><th>Credits</th><td>5 credits</td></tr>
          <tr><th>Semester</th><td>Winter</td></tr>
          <tr><th>Language of instruction</th><td>${rawLanguage}</td></tr>
        </table>
        <h2>Syllabus</h2>
        <p>Graph algorithms and shortest paths.</p>
      </main></body></html>`;

      const extracted = await extractDocument(
        { bytes: utf8(html), contentType: "text/html; charset=utf-8" },
        brnoFitExtractionProfile,
      );

      expect(extracted.extractorVersion).toBe(
        "rules@1.0.0+brno-fit-html@1.1.2",
      );
      expect(brnoFitConnector.normalizer.version).toBe(
        "brno-fit-html-norm@1.1.2",
      );
      expect(extracted.fields.languages).toEqual([]);
      expect(extracted.qualityReport.needsReview).toBe(true);
      expect(extracted.qualityReport.doubtfulFields).toContainEqual({
        field: "languages",
        reason: "conditional_language",
      });
      expect(extracted.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      const languageFragments = extracted.fragments.filter(
        (fragment) => fragment.field === "languages",
      );
      expect(languageFragments).toHaveLength(1);
      expect(languageFragments[0]?.text).toBe(rawLanguage);
    },
  );
});

describe("FU-04 · Jönköping JTH connector (jonkoping-syllabus-html)", () => {
  it("parses gzipped sitemaps, strips responsible/examiner from ju.se editions, and extracts exact hp credits", async () => {
    const urlsetXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset>
        <url><loc>https://ju.se/en/about-us</loc></url>
        <url><loc>https://ju.se/en/education/programme-courses/data-science-autumn-2026</loc></url>
        <url><loc>https://ju.se/en/education/courses/ml-2026</loc></url>
      </urlset>`;
    const gzBytes = gzipSync(Buffer.from(urlsetXml, "utf8"));
    const decoded = decodeSitemapBytes(gzBytes);
    const parsedMap = parseJonkopingSitemapXml(decoded);
    expect(parsedMap).toEqual({
      kind: "urlset",
      urls: [
        "https://ju.se/en/education/programme-courses/data-science-autumn-2026",
        "https://ju.se/en/education/courses/ml-2026",
      ],
    });

    const editionHtml = `<html><body>
      <dl>
        <dt>School</dt><dd>School of Engineering</dd>
        <dt>Level</dt><dd>First cycle</dd>
        <dt>Period</dt><dd>Autumn 2026</dd>
        <dt>Application code</dt><dd>JU-4209</dd>
      </dl>
      <a href="https://syllabus.ju.se/Syllabus/CourseOccasion/65f264a5-3a0f-11f0-b454-10049b20482b?lang=sv">Syllabus</a>
      <section class="course-responsible">
        <h3>Course responsible / Examiner</h3>
        <p>Prof. Hidden Examiner, hidden.examiner@ju.test, +46 36 10 10 10</p>
      </section>
    </body></html>`;
    const edition = parseJonkopingEditionHtml(
      editionHtml,
      "https://ju.se/en/education/programme-courses/data-science-autumn-2026",
    );
    expect(edition).toEqual({
      editionUrl:
        "https://ju.se/en/education/programme-courses/data-science-autumn-2026",
      syllabusUrl:
        "https://syllabus.ju.se/Syllabus/CourseOccasion/65f264a5-3a0f-11f0-b454-10049b20482b?lang=en",
      occasionUuid: "65f264a5-3a0f-11f0-b454-10049b20482b",
      school: "School of Engineering",
      level: "First cycle",
      period: "Autumn 2026",
      applicationCode: "JU-4209",
      droppedPiiBlocks: 1,
    });
    expect(JSON.stringify(edition)).not.toContain("Hidden Examiner");

    const syllabusHtml = `<!doctype html><html><head>
      <meta charset="iso-8859-1" />
    </head><body><main>
      <h1>Data Science</h1>
      <dl>
        <dt>Course Code</dt><dd>TDSR22</dd>
        <dt>Credits</dt><dd>7.5 credits</dd>
        <dt>Valid From</dt><dd>Autumn 2026</dd>
      </dl>
      <h2>Intended Learning Outcomes (ILO)</h2>
      <p>Demonstrate knowledge of exploratory data analysis and statistical modelling.</p>
      <h2>Content</h2>
      <p>Data cleaning, visualization, regression and reproducible workflows.</p>
      <h2>Type of instruction</h2>
      <p>Lectures and labs. Language of instruction is in English.</p>
    </main></body></html>`;

    const extracted = await extractDocument(
      { bytes: utf8(syllabusHtml), contentType: "text/html; charset=utf-8" },
      jonkopingExtractionProfile,
    );
    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.fields.code).toBe("TDSR22");
    expect(extracted.fields.period).toBeNull();
    expect(extracted.qualityReport.missingFields).toEqual(["period"]);
    expect(extracted.fragments.some((f) => f.field === "period")).toBe(false);

    for (const label of ["Semester", "Study period", "Period"]) {
      const explicit = await extractDocument(
        {
          bytes: utf8(
            syllabusHtml.replace(
              "</dl>",
              `<dt>${label}</dt><dd>Spring 2028</dd></dl>`,
            ),
          ),
          contentType: "text/html; charset=utf-8",
        },
        jonkopingExtractionProfile,
      );
      expect(explicit.fields.period).toBe("Spring 2028");
      expect(explicit.qualityReport.missingFields).toEqual([]);
      expect(
        explicit.fragments
          .filter((f) => f.field === "period")
          .map((f) => f.text),
      ).toEqual(["Spring 2028"]);
    }
    expect(extracted.fields.credits).toEqual({
      value: "7.5",
      system: JONKOPING_CREDIT_SYSTEM,
      raw: "7.5 credits",
    });
    expect(extracted.fields.languages).toEqual(["English"]);
    expect(extracted.fields.learningOutcomes).toContain("exploratory data");
    expect(extracted.fields.contents).toContain("reproducible workflows");
  });

  it("extracts title, hp credits and nested ILO subsections from live COURSE SYLLABUS layout", async () => {
    const liveSyllabusHtml = `<!doctype html><html><body><main>
      <h1>COURSE SYLLABUS</h1>
      <p class="huvudBenamning">Distributed Data Engineering, 15 credits</p>
      <p>Distribuerad datateknik, 15 högskolepoäng</p>
      <p>Course Code: SYNJ14</p>
      <p>Valid From: Sep 01, 2026</p>
      <h2>Intended Learning Outcomes (ILO)</h2>
      <p>On completion of the course the student will be able to:</p>
      <h3>Knowledge and understanding</h3>
      <p>1. Explain fault-tolerant stream processing architectures.</p>
      <h3>Skills and abilities</h3>
      <p>2. Build reproducible analytical data pipelines.</p>
      <h3>Judgement and approach</h3>
      <p>3. Evaluate consistency trade-offs in distributed storage.</p>
      <h2>Content</h2>
      <p>Event logs, partitioning, stream joins and observability.</p>
      <h2>Type of instruction</h2>
      <p>Lectures and labs. Language of instruction is English.</p>
      <h2>Course literature</h2>
      <table><tr><th>Title</th><td>Synthetic Bibliography Title</td></tr></table>
    </main></body></html>`;

    const extracted = await extractDocument(
      {
        bytes: utf8(liveSyllabusHtml),
        contentType: "text/html; charset=utf-8",
      },
      jonkopingExtractionProfile,
    );
    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.qualityReport.missingFields).toEqual(["period"]);
    expect(extracted.fields.code).toBe("SYNJ14");
    expect(extracted.fields.title).toBe("Distributed Data Engineering");
    expect(extracted.fields.credits).toEqual({
      value: "15",
      system: JONKOPING_CREDIT_SYSTEM,
      raw: "15 credits",
    });
    expect(extracted.fields.period).toBeNull();
    expect(extracted.fragments.some((f) => f.field === "period")).toBe(false);
    expect(extracted.fields.languages).toEqual(["English"]);
    expect(extracted.fields.learningOutcomes).toContain("stream processing");
    expect(extracted.fields.learningOutcomes).toContain("analytical data");
    expect(extracted.fields.learningOutcomes).toContain(
      "consistency trade-offs",
    );
  });
});

describe("FU-05 · University of Bergen connector (bergen-uib-html)", () => {
  it("enforces 10s interval floor, parses paginated listings and strips Coordinator/Contact blocks", async () => {
    expect(BERGEN_MIN_INTERVAL_SECONDS).toBe(10);
    expect(
      buildBergenCourseUrl({ courseCode: "INF214", startSemester: "2026H" }),
    ).toBe("https://www.uib.no/en/studies/courses/inf214?start_semester=2026H");

    const parsed = parseBergenListingHtml(
      `<ul>
        <li><a href="/en/studies/courses/inf214">INF214 Concurrent Programming</a></li>
      </ul>
      <a rel="next" href="/en/studies/courses?subject=2&page=1">Next</a>`,
      { startSemester: "2026H" },
    );
    expect(parsed.hasNextPage).toBe(true);
    expect(parsed.guides).toEqual([
      {
        code: "INF214",
        title: "Concurrent Programming",
        guideUrl:
          "https://www.uib.no/en/studies/courses/inf214?start_semester=2026H",
      },
    ]);

    const html = `<html><body><main>
      <h1>Concurrent Programming</h1>
      <dl>
        <dt>Course code</dt><dd>INF214</dd>
        <dt>ECTS credits</dt><dd>10</dd>
        <dt>Semester of Instruction</dt><dd>Autumn</dd>
        <dt>Teaching language</dt><dd>English</dd>
      </dl>
      <h2>Objectives and Content</h2>
      <p>Processes, threads, locks, semaphores and actor-based concurrency.</p>
      <h2>Learning Outcomes</h2>
      <p>Reason about safety and liveness properties in concurrent programs.</p>
      <h2>Course Coordinator</h2>
      <p>Prof. Hidden Bergen Coordinator</p>
      <h2>Contact information</h2>
      <p>hidden.bergen@uib.test</p>
    </main></body></html>`;

    const extracted = await extractDocument(
      { bytes: utf8(html), contentType: "text/html; charset=utf-8" },
      bergenExtractionProfile,
    );
    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.fields.code).toBe("INF214");
    expect(extracted.fields.credits).toEqual({
      value: "10",
      system: "ECTS",
      raw: "10",
    });
    expect(extracted.fields.languages).toEqual(["English"]);

    const serialized = allExtractedText(extracted);
    expect(serialized).not.toContain("Hidden Bergen Coordinator");
    expect(serialized).not.toContain("hidden.bergen@uib.test");
  });

  it("handles Drupal empty overlay links in listings and HTML5 <div>-wrapped <dl class='course-summary'> cards", async () => {
    const drupalListing = parseBergenListingHtml(`
      <article>
        <a href="/en/studies/courses/syn100"></a>
        <h3><a href="/en/studies/courses/syn100">Synthetic Foundations of AI</a></h3>
        <span>SYN100</span>
      </article>
    `);
    expect(drupalListing.guides).toEqual([
      {
        code: "SYN100",
        title: "Synthetic Foundations of AI",
        guideUrl: "https://www.uib.no/en/studies/courses/syn100",
      },
    ]);

    const drupalCardHtml = `<html><body><main>
      <h1 class="course-title">Concurrent Programming (Synthetic)</h1>
      <dl class="gallery-flex-gutter course-summary">
        <div>
          <dt>ECTS credits</dt><dd>10</dd>
          <dt>Course Coordinator</dt>
          <dd>Prof. Hidden Bergen Uno<br/>Dra. Hidden Bergen Dos</dd>
          <dd>Dr. Hidden Bergen Tres</dd>
        </div>
        <div>
          <dt>Course Coordinator</dt><dd>Prof. Hidden Summary Coordinator</dd>
          <dt>Teaching semesters</dt>Autumn
          <dt>Course code</dt><dd>SYN214</dd>
        </div>
        <div><dt>Teaching language</dt><dd>English</dd></div>
      </dl>
      <h2>Objectives and Content</h2>
      <p>Threads, locks, actors and memory models.</p>
      <h2>Learning Outcomes</h2>
      <p>Verify liveness and freedom from race conditions.</p>
      <h2>ECTS Credits</h2>
      <p>10 ECTS</p>
      <h2>Semester of Instruction</h2>
      <p>Autumn</p>
    </main></body></html>`;

    const extracted = await extractDocument(
      { bytes: utf8(drupalCardHtml), contentType: "text/html; charset=utf-8" },
      bergenExtractionProfile,
    );
    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.qualityReport.missingFields).toEqual([]);
    expect(extracted.fields.code).toBe("SYN214");
    expect(extracted.fields.title).toBe("Concurrent Programming (Synthetic)");
    expect(extracted.fields.credits).toEqual({
      value: "10",
      system: "ECTS",
      raw: "10",
    });
    expect(extracted.fields.period).toBe("Autumn");
    expect(extracted.fields.languages).toEqual(["English"]);
    const bergenSerialized = allExtractedText(extracted);
    expect(bergenSerialized).not.toContain("Hidden Summary Coordinator");
    expect(bergenSerialized).not.toContain("Hidden Bergen Uno");
    expect(bergenSerialized).not.toContain("Hidden Bergen Dos");
    expect(bergenSerialized).not.toContain("Hidden Bergen Tres");
  });

  it("flags conditional semester-specific language prose for human review while preserving the verbatim citation", async () => {
    const conditionalLangCases = [
      "Norwegian,except autumn semester 2026 English will be teaching language",
      "Norwegian. Spring 2026: English",
    ];

    for (const rawLang of conditionalLangCases) {
      const html = `<html><body><main>
        <h1>Synthetic Conditional Language Course</h1>
        <dl class="course-summary">
          <div><dt>Course code</dt><dd>SYN113</dd></div>
          <div><dt>ECTS credits</dt><dd>10</dd></div>
          <div><dt>Teaching semesters</dt><dd>Autumn</dd></div>
          <div><dt>Teaching language</dt><dd>${rawLang}</dd></div>
        </dl>
        <h2>Objectives and Content</h2>
        <p>Operating systems concepts, virtual memory and scheduling.</p>
        <h2>Learning Outcomes</h2>
        <p>Explain process isolation and memory management.</p>
        <h2>Course Administrator</h2>
        <p>See https://www.uib.no/nb/personer/fiktiv.person for details.</p>
      </main></body></html>`;

      const extracted = await extractDocument(
        { bytes: utf8(html), contentType: "text/html; charset=utf-8" },
        bergenExtractionProfile,
      );
      expect(extracted.fields.languages).toEqual([]);
      expect(extracted.qualityReport.needsReview).toBe(true);
      expect(extracted.qualityReport.doubtfulFields).toContainEqual({
        field: "languages",
        reason: "conditional_language",
      });
      expect(extracted.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      const langFragments = extracted.fragments.filter(
        (f) => f.field === "languages",
      );
      expect(langFragments).toHaveLength(1);
      expect(langFragments[0]?.text).toBe(rawLang);
      expect(allExtractedText(extracted)).not.toContain("fiktiv.person");
    }
  });

  it("validates canonical Bergen course URLs and explicit semester validity without extrapolating years", async () => {
    expect(parseBergenSemesterCode("2026H")).toEqual({
      code: "2026H",
      year: 2026,
      term: "autumn",
      academicYear: "2026-27",
    });
    expect(parseBergenSemesterCode("2027v")).toEqual({
      code: "2027V",
      year: 2027,
      term: "spring",
      academicYear: "2026-27",
    });
    expect(parseBergenSemesterCode("2027H")).toEqual({
      code: "2027H",
      year: 2027,
      term: "autumn",
      academicYear: "2027-28",
    });
    expect(parseBergenSemesterCode("2027X")).toBeNull();
    expect(() =>
      buildBergenCourseUrl({ courseCode: "SYN214", startSemester: "2027X" }),
    ).toThrow(RangeError);

    expect(
      parseBergenCourseUrl(
        "https://www.uib.no/en/studies/courses/syn214?start_semester=2026H",
      ),
    ).toEqual({
      courseCode: "SYN214",
      startSemester: "2026H",
      semesterInfo: {
        code: "2026H",
        year: 2026,
        term: "autumn",
        academicYear: "2026-27",
      },
      canonicalUrl:
        "https://www.uib.no/en/studies/courses/syn214?start_semester=2026H",
    });
    expect(
      parseBergenCourseUrl("https://evil.example/en/studies/courses/syn214"),
    ).toBeNull();
    expect(
      parseBergenCourseUrl(
        "https://www.uib.no/en/studies/courses/syn214?start_semester=2026H&extra=1",
      ),
    ).toBeNull();

    // Unavailable future semester stub ("No course description available") fails closed to needsReview.
    const unavailableStub = `<html><body><main>
      <h1>Synthetic Future Course</h1>
      <div role="status">No course description available for this semester.</div>
      <dl class="course-summary">
        <div><dt>Course code</dt><dd>SYN214</dd></div>
        <div><dt>ECTS credits</dt><dd>10</dd></div>
        <div><dt>Teaching semesters</dt><dd>Autumn</dd></div>
        <div><dt>Teaching language</dt><dd>English</dd></div>
      </dl>
    </main></body></html>`;
    const stubExtracted = await extractDocument(
      {
        bytes: utf8(unavailableStub),
        contentType: "text/html; charset=utf-8",
      },
      bergenExtractionProfile,
    );
    expect(stubExtracted.qualityReport.needsReview).toBe(true);
    expect(stubExtracted.qualityReport.missingFields).toContain("contents");
  });
});

it.each([
  { profile: pazmanyExtractionProfile, heading: "COURSE DESCRIPTION" },
  { profile: tuDresdenExtractionProfile, heading: "Content" },
])(
  "preserves repeated margins in $profile.profileId",
  async ({ profile, heading }) => {
    const header = "PROYECTO FICTICIO";
    const footer = "Vicerrectorado de Ejemplos";
    const bytes = buildSyntheticPdf({
      pages: [
        [header, "GUÍA DOCENTE", "PROYECTO", footer],
        [header, heading, "Methods.", footer],
        [header, "Applications.", "Examples.", footer],
      ],
    });
    const result = await extractDocument({ bytes }, profile);
    expect(result.fields.contents).toBe(
      `Methods.\n${footer}\n\n${header}\nApplications.\nExamples.\n${footer}`,
    );
  },
);

describe("FU-06 · Pázmány ITK connector (pazmany-itk-pdf)", () => {
  it("drops Author, pages 11-12 and LECTURER; flags 1-4 credit range and NA. description as needsReview; never assumes English", async () => {
    expect(PAZMANY_PII_DIRECTORY_PAGES).toEqual([11, 12]);

    const catalogs = parsePazmanyLandingHtml(
      `<a href="/storage/tinymce/uploads/Course-Catalogue-2026-2027_final.pdf">Course Catalogue 2026-2027</a>`,
    );
    expect(catalogs).toEqual([
      {
        title: "Course Catalogue 2026-2027",
        catalogPdfUrl:
          "https://itk.ppke.hu/storage/tinymce/uploads/Course-Catalogue-2026-2027_final.pdf",
      },
    ]);

    expect(
      hasPazmanyLanguageUncertainty({
        title: "Algorithms (Algoritmusok és adatszerkezetek)",
        recommendedLevel: "BSC / MSC",
        explicitLanguages: [],
      }),
    ).toBe(true);
    expect(
      hasPazmanyLanguageUncertainty({
        title: "Machine Learning",
        recommendedLevel: "MSC",
        explicitLanguages: ["English"],
      }),
    ).toBe(false);

    // 1. Clean course card with 12 pages where pages 11-12 contain coordinators directory.
    const fillerPages = Array.from({ length: 9 }, (_, i) => [
      `Catalogue overview page ${i + 2}`,
    ]);
    const pdfClean = buildSyntheticPdf({
      author: "Hidden Word365 Author",
      pages: [
        [
          "SUBJECT NAME: Neural Networks",
          "SUBJECT CODE: P-ITSZT-0017",
          "SEMESTER: AUTUMN",
          "ECTS CREDIT VALUE: 4",
          "LECTURER: Dr. Hidden Pazmany Lecturer",
          "COURSE DESCRIPTION",
          "Backpropagation, convolutional architectures and regularization methods.",
        ],
        ...fillerPages,
        [
          "COORDINATORS AND TUITION FEES",
          "Coordinator: Hidden Coordinator One, coord1@itk.test",
        ],
        [
          "COORDINATORS AND TUITION FEES",
          "Coordinator: Hidden Coordinator Two, coord2@itk.test",
        ],
      ],
    });

    const cleanRes = await extractDocument(
      { bytes: pdfClean },
      pazmanyExtractionProfile,
    );
    expect(cleanRes.qualityReport.needsReview).toBe(false);
    expect(cleanRes.fields.code).toBe("P-ITSZT-0017");
    expect(cleanRes.fields.credits).toEqual({
      value: "4",
      system: "ECTS",
      raw: "4",
    });
    // Never assume English when no explicit language field is present.
    expect(cleanRes.fields.languages).toEqual([]);
    expect(cleanRes.pii.breakdown.metadata).toBe(1);
    expect(cleanRes.pii.breakdown.sections).toBeGreaterThanOrEqual(2);
    expect(cleanRes.pii.breakdown.inlineZones).toBeGreaterThanOrEqual(1);

    const cleanSerialized = allExtractedText(cleanRes);
    expect(cleanSerialized).not.toContain("Hidden Word365 Author");
    expect(cleanSerialized).not.toContain("Hidden Pazmany Lecturer");
    expect(cleanSerialized).not.toContain("Hidden Coordinator One");
    expect(cleanSerialized).not.toContain("Hidden Coordinator Two");
    expect(cleanSerialized).not.toContain("coord1@itk.test");

    // 2. Credit range `1-4 CREDITS` + description `NA.` -> must pass to `needsReview`.
    const pdfDoubtful = buildSyntheticPdf({
      pages: [
        [
          "SUBJECT NAME: Research Seminar (Kutatási szeminárium)",
          "SUBJECT CODE: P-ITSZT-0099",
          "SEMESTER: SPRING",
          "ECTS CREDIT VALUE: 1-4 CREDITS",
          "LECTURER: Dr. Hidden Seminar Lead",
          "COURSE DESCRIPTION: NA.",
        ],
      ],
    });

    const doubtfulRes = await extractDocument(
      { bytes: pdfDoubtful },
      pazmanyExtractionProfile,
    );
    expect(doubtfulRes.qualityReport.needsReview).toBe(true);
    expect(doubtfulRes.fields.credits).toBeNull();
    expect(doubtfulRes.fields.contents).toBeNull();
    expect(doubtfulRes.qualityReport.doubtfulFields).toEqual(
      expect.arrayContaining([
        { field: "credits", reason: "credit_range" },
        { field: "contents", reason: "placeholder" },
      ]),
    );
    expect(allExtractedText(doubtfulRes)).not.toContain("Hidden Seminar Lead");

    // 3. Live space-delimited catalogue lines (no colons) must strip LECTURER without eating next line.
    const pdfSpaceDelimited = buildSyntheticPdf({
      author: "Hidden Space Author",
      pages: [
        [
          "SUBJECT NAME Synthetic Backend Engineering",
          "SEMESTER AUTUMN",
          "SUBJECT CODE P-SYN-0017",
          "ECTS CREDIT VALUE 2 CREDITS",
          "RECOMMENDED LEVEL OF STUDY MSC",
          "LECTURER DR. HIDDEN SPACE LECTURER",
          "ASSESSMENT TYPE PRACTICAL MARK",
          "COURSE DESCRIPTION",
          "Synthetic enterprise APIs, persistence layers and container builds.",
        ],
      ],
    });

    const spaceRes = await extractDocument(
      { bytes: pdfSpaceDelimited },
      pazmanyExtractionProfile,
    );
    expect(spaceRes.qualityReport.needsReview).toBe(false);
    expect(spaceRes.fields.code).toBe("P-SYN-0017");
    expect(spaceRes.fields.title).toBe("Synthetic Backend Engineering");
    expect(spaceRes.fields.credits).toEqual({
      value: "2",
      system: "ECTS",
      raw: "2 CREDITS",
    });
    expect(spaceRes.fields.period).toBe("AUTUMN");
    expect(spaceRes.fields.languages).toEqual([]);
    expect(spaceRes.pii.breakdown.inlineZones).toBe(1);
    const spaceText = allExtractedText(spaceRes);
    expect(spaceText).not.toContain("HIDDEN SPACE LECTURER");
    expect(spaceText).toContain("ASSESSMENT TYPE PRACTICAL MARK");

    // 4. Multi-course Pázmány PDF with two complete courses (both titled, distinct credits):
    // must fail closed with needsReview=true and never emit mixed fields or mixed fragments.
    const pdfMultiCourse = buildSyntheticPdf({
      author: "Hidden Multi Author",
      pages: [
        [
          "SUBJECT NAME Synthetic Machine Learning",
          "SEMESTER AUTUMN",
          "SUBJECT CODE P-SYN-0101",
          "ECTS CREDIT VALUE 3 CREDITS",
          "LECTURER DR. HIDDEN FIRST LECTURER",
          "COURSE DESCRIPTION",
          "Supervised learning, cross-validation and decision trees.",
        ],
        [
          "SUBJECT NAME Synthetic Embedded Systems",
          "SEMESTER SPRING",
          "SUBJECT CODE P-SYN-0202",
          "ECTS CREDIT VALUE 5 CREDITS",
          "LECTURER PROF. HIDDEN SECOND LECTURER",
          "COURSE DESCRIPTION",
          "Microcontroller interrupts, timers and real-time scheduling.",
        ],
      ],
    });

    const multiRes = await extractDocument(
      { bytes: pdfMultiCourse },
      pazmanyExtractionProfile,
    );
    expect(multiRes.qualityReport.needsReview).toBe(true);
    expect(multiRes.qualityReport.doubtfulFields).toEqual([
      { field: "code", reason: "multiple_course_codes" },
    ]);
    expect(multiRes.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(multiRes.fields).toEqual({
      code: null,
      title: null,
      credits: null,
      period: null,
      languages: [],
      contents: null,
      learningOutcomes: null,
    });
    expect(multiRes.fragments).toEqual([]);
    expect(multiRes.pii.breakdown.metadata).toBe(1);
    expect(multiRes.pii.breakdown.inlineZones).toBe(2);
    const multiText = allExtractedText(multiRes);
    expect(multiText).not.toContain("Hidden Multi Author");
    expect(multiText).not.toContain("HIDDEN FIRST LECTURER");
    expect(multiText).not.toContain("HIDDEN SECOND LECTURER");
  });
});

describe("FU-07 & FU-10 · Shared Polish syllabus connector (AGH & Lodz)", () => {
  it("parses data-syllabus-id plans and strips coordinator/lecturer/instructor across both AGH and Lodz", async () => {
    const planHtml = `<table>
      <tr>
        <td>ECSCS.Ii1.07037.22</td>
        <td>Distributed Systems</td>
        <td>5</td>
        <td><button data-syllabus-id="2eef9d42-1111-2222-3333-444444444444">Syllabus</button></td>
      </tr>
    </table>`;
    const discovered = parseSylabusPlPlanHtml(planHtml, {
      baseUrl: "https://sylabusy.agh.edu.pl",
    });
    expect(discovered).toEqual([
      {
        syllabusId: "2eef9d42-1111-2222-3333-444444444444",
        code: "ECSCS.Ii1.07037.22",
        title: "Distributed Systems",
        credits: "5",
        guideUrl:
          "https://sylabusy.agh.edu.pl/en/document/2eef9d42-1111-2222-3333-444444444444.html",
      },
    ]);

    const aghHtml = `<html><body><main>
      <h1>Distributed Systems</h1>
      <table>
        <tr><td>Course code</td><td>ECSCS.Ii1.07037.22</td></tr>
        <tr><td>Number of ECTS credits</td><td>5</td></tr>
        <tr><td>Period</td><td>Semester 1</td></tr>
        <tr><td>Lecture languages</td><td>English</td></tr>
        <tr><td>Course coordinator</td><td>Dr. Hidden Agh Coordinator</td></tr>
        <tr><td>Lecturer</td><td>Prof. Hidden Agh Lecturer</td></tr>
      </table>
      <h2>Course's learning outcomes</h2>
      <p>W1: Understand consensus algorithms and replication.</p>
      <h2>Program content</h2>
      <p>Logical clocks, Raft, fault tolerance and distributed storage.</p>
    </main></body></html>`;

    const aghRes = await extractDocument(
      { bytes: utf8(aghHtml), contentType: "text/html; charset=utf-8" },
      aghExtractionProfile,
    );
    expect(aghRes.profileId).toBe(AGH_CONNECTOR_ID);
    expect(aghRes.qualityReport.needsReview).toBe(false);
    expect(aghRes.fields.credits).toEqual({
      value: "5",
      system: "ECTS",
      raw: "5",
    });
    expect(allExtractedText(aghRes)).not.toContain("Hidden Agh Coordinator");
    expect(allExtractedText(aghRes)).not.toContain("Hidden Agh Lecturer");

    const lodzHtml = `<html><body><main>
      <h1>Software Engineering</h1>
      <table>
        <tr><td>Course code</td><td>S02-CSC-1SO-00036-00</td></tr>
        <tr><td>Total ECTS points</td><td>6</td></tr>
        <tr><td>Period</td><td>Semester 1</td></tr>
        <tr><td>Language of instruction</td><td>English</td></tr>
        <tr><td>Course coordinator</td><td>Dr. Hidden Lodz Coordinator</td></tr>
        <tr><td>Course instructor(s)</td><td>Mgr. Hidden Lodz One<br/>Mgr. Hidden Lodz Two</td></tr>
      </table>
      <h2>Learning outcomes</h2>
      <p>Specify, design and verify modular software architectures.</p>
      <h2>Course contents</h2>
      <p>Requirements engineering, architecture patterns, testing and CI.</p>
    </main></body></html>`;

    const lodzRes = await extractDocument(
      { bytes: utf8(lodzHtml), contentType: "text/html; charset=utf-8" },
      lodzExtractionProfile,
    );
    expect(lodzRes.profileId).toBe(LODZ_CONNECTOR_ID);
    expect(lodzRes.qualityReport.needsReview).toBe(false);
    expect(lodzRes.fields.code).toBe("S02-CSC-1SO-00036-00");
    expect(lodzRes.fields.credits).toEqual({
      value: "6",
      system: "ECTS",
      raw: "6",
    });
    const lodzText = allExtractedText(lodzRes);
    expect(lodzText).not.toContain("Hidden Lodz Coordinator");
    expect(lodzText).not.toContain("Hidden Lodz One");
    expect(lodzText).not.toContain("Hidden Lodz Two");

    // Live Lodz layout: "Contents - detailed selection" heading + Academic teacher PII label.
    const lodzLiveHtml = `<html><body><main>
      <h1>Databases</h1>
      <table>
        <tr><td>Course code</td><td>W02-CSC-1SO-04032-00</td></tr>
        <tr><td>Total ECTS points</td><td>4</td></tr>
        <tr><td>Period</td><td>Semester 3</td></tr>
        <tr><td>Language of instruction</td><td>English</td></tr>
        <tr><td>Academic teacher</td><td>Dr. Hidden Academic Teacher</td></tr>
      </table>
      <h2>Contents - detailed selection</h2>
      <p>SQL queries, joins, filtering, grouping and aggregate functions.</p>
    </main></body></html>`;

    const lodzLiveRes = await extractDocument(
      { bytes: utf8(lodzLiveHtml), contentType: "text/html; charset=utf-8" },
      lodzExtractionProfile,
    );
    expect(lodzLiveRes.qualityReport.needsReview).toBe(false);
    expect(lodzLiveRes.fields.contents).toContain("SQL queries");
    expect(allExtractedText(lodzLiveRes)).not.toContain(
      "Hidden Academic Teacher",
    );

    // Live AGH/Lodz document layout: title in .syllabus-name (no <h1>) and summary cells using .row_header.
    const livePolishHtml = `<html><body><main>
      <div class="text-center syllabus-name">Introduction to Computing (Synthetic)</div>
      <h2>Basic information</h2>
      <dl>
        <dt>Course code</dt><dd>SYN.Ii1.07037.26</dd>
        <dt>Lecture languages</dt><dd>English</dd>
        <dt>Course coordinator</dt><dd>Dr. Hidden Polish Coordinator</dd>
        <dt>Lecturer</dt><dd>Prof. Hidden Polish Lecturer</dd>
      </dl>
      <table class="table">
        <tr>
          <td><div class="row_header">Period</div><div>Semester 1</div></td>
          <td><div class="row_header">Method of verification</div><div>Exam</div></td>
          <td><div class="row_header">Number of ECTS credits</div><div>5</div></td>
        </tr>
      </table>
      <h2>Course's learning outcomes</h2>
      <p>W1: Apply number systems and digital logic fundamentals.</p>
      <h2>Program content</h2>
      <p>Boolean algebra, computer architecture and algorithmic problem solving.</p>
    </main></body></html>`;

    const aghLiveRes = await extractDocument(
      { bytes: utf8(livePolishHtml), contentType: "text/html; charset=utf-8" },
      aghExtractionProfile,
    );
    expect(aghLiveRes.qualityReport.needsReview).toBe(false);
    expect(aghLiveRes.qualityReport.missingFields).toEqual([]);
    expect(aghLiveRes.fields.code).toBe("SYN.Ii1.07037.26");
    expect(aghLiveRes.fields.title).toBe(
      "Introduction to Computing (Synthetic)",
    );
    expect(aghLiveRes.fields.credits).toEqual({
      value: "5",
      system: "ECTS",
      raw: "5",
    });
    expect(aghLiveRes.fields.period).toBe("Semester 1");
    expect(aghLiveRes.fields.languages).toEqual(["English"]);
    expect(allExtractedText(aghLiveRes)).not.toContain(
      "Hidden Polish Coordinator",
    );
    expect(allExtractedText(aghLiveRes)).not.toContain(
      "Hidden Polish Lecturer",
    );
  });

  it("omits AGH staff publications from AR-13 without dropping academic evidence", async () => {
    const guide = (researcher: string) => ({
      bytes: utf8(`<html><body><main>
        <div class="syllabus-name">Synthetic data processing</div>
        <h2>Basic information</h2>
        <dl>
          <dt>Course code</dt><dd>SYN.Ii1.12345.26</dd>
          <dt>Lecture languages</dt><dd>Polish</dd>
        </dl>
        <table><tr>
          <td><div class="row_header">Period</div><div>Semester 3</div></td>
          <td><div class="row_header">Number of ECTS credits</div><div>4</div></td>
        </tr></table>
        <h2>Program content</h2>
        <p>Transform typed datasets.</p>
        <h2>Scientific research and publications</h2>
        <strong>Publications</strong>
        <ol><li>A synthetic paper by ${researcher}.</li></ol>
        <h2>Course's learning outcomes</h2>
        <p>Verify dataset constraints.</p>
      </main></body></html>`),
      contentType: "text/html; charset=utf-8",
      url: "https://sylabusy.agh.edu.pl/en/document/synthetic.html",
    });

    const first = guide("Hidden Synthetic One");
    const edited = guide("Hidden Synthetic Two");
    const normalized = await aghConnector.normalizer.normalize(first);
    expect(normalized).toContain("Transform typed datasets.");
    expect(normalized).toContain("Verify dataset constraints.");
    expect(normalized).not.toContain("Hidden Synthetic");

    const original = await computeFingerprints(first, aghConnector.normalizer);
    const changed = await computeFingerprints(edited, aghConnector.normalizer);
    expect(changed.fileSha256).not.toBe(original.fileSha256);
    expect(changed.normalizedTextSha256).toBe(original.normalizedTextSha256);

    const extraction = await extractDocument(first, aghExtractionProfile);
    expect(extraction.fields.code).toBe("SYN.Ii1.12345.26");
    expect(extraction.fields.period).toBe("Semester 3");
    expect(extraction.fields.languages).toEqual(["Polish"]);
    expect(extraction.fields.credits?.value).toBe("4");
    expect(extraction.fields.contents).toContain("Transform typed datasets.");
    expect(extraction.fields.learningOutcomes).toContain(
      "Verify dataset constraints.",
    );
  });

  it("extracts Lodz detailed table contents and excludes staff publications from AR-13", async () => {
    const guide = (researcher: string) => ({
      bytes: utf8(`<html><body><main>
        <div class="syllabus-name">Synthetic databases</div>
        <h2>Basic information</h2>
        <dl>
          <dt>Course code</dt><dd></dd>
          <dt>Language of instruction</dt><dd>English</dd>
          <dt>Course coordinator</dt><dd>${researcher}</dd>
        </dl>
        <table><tr>
          <td><div class="row_header">Period</div><div>Semester 3</div></td>
          <td><div class="row_header">Total ECTS points</div><div>4</div></td>
        </tr></table>
        <h2>Learning outcomes</h2>
        <p>Design a normalized schema.</p>
        <h2>Complementary information</h2>
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <table><tr><th>no.</th><th>Contents - detailed selection</th><th>Outcomes</th></tr>
            <tr><td>1.</td><td>Compare SQL joins.</td><td>U1</td></tr></table>
        </div>
        <div class="table-responsive">
          <span class="cc-table-header">Teaching methods and techniques, passing conditions</span>
          <table><tr><td>Laboratory</td><td>Assessment only.</td></tr></table>
        </div>
        <h2>Research and publications</h2>
        <ol><li>A synthetic paper by ${researcher}.</li></ol>
      </main></body></html>`),
      contentType: "text/html; charset=utf-8",
      url: "https://sylabus.p.lodz.pl/en/document/synthetic.html",
    });

    const first = guide("Hidden Synthetic One");
    const edited = guide("Hidden Synthetic Two");
    const extraction = await extractDocument(first, lodzExtractionProfile);
    expect(extraction.fields).toMatchObject({
      code: null,
      title: "Synthetic databases",
      credits: { value: "4", system: "ECTS" },
      period: "Semester 3",
      languages: ["English"],
    });
    expect(extraction.fields.learningOutcomes).toContain(
      "Design a normalized schema.",
    );
    expect(extraction.fields.contents).toContain("Compare SQL joins.");
    expect(extraction.fields.contents).not.toContain("Assessment only.");
    expect(extraction.fragments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "contents",
          text: expect.stringContaining("Compare SQL joins."),
          locator: expect.objectContaining({
            section: "Contents - detailed selection",
          }),
        }),
      ]),
    );
    expect(extraction.qualityReport.missingFields).toEqual(["code"]);
    expect(extraction.qualityReport.needsReview).toBe(true);
    expect(allExtractedText(extraction)).not.toContain("Hidden Synthetic");

    const normalized = await lodzConnector.normalizer.normalize(first);
    expect(normalized).toContain("Compare SQL joins.");
    expect(normalized).not.toContain("Hidden Synthetic");
    const original = await computeFingerprints(first, lodzConnector.normalizer);
    const changed = await computeFingerprints(edited, lodzConnector.normalizer);
    expect(changed.fileSha256).not.toBe(original.fileSha256);
    expect(changed.normalizedTextSha256).toBe(original.normalizedTextSha256);
  });
});

describe("FU-08 · TU Dresden connector (tu-dresden-pdf)", () => {
  it("extracts alternate column headings and preserves title punctuation, alternatives and page locators", async () => {
    const bytes = buildSyntheticPdf({
      author: "Hidden Author",
      pages: [
        [
          "Module name Data Systems: Design and Testing",
          "Module number SYN-42",
          "Responsible Prof. Hidden Instructor",
          "lecturer hidden@example.test",
          "Qualification Students can compare deterministic schedulers.",
          "objectives They can justify their choice.",
          "contents Contents of the module include task queues.",
          "contents are arranged by topic.",
          "Forms of teaching The module includes project work.",
          "and learning The teaching language of the lectures may be German or English.",
          "Requirements for",
          "participation Introductory mathematics.",
        ],
        [
          "Conditions for The credit points are earned by examination.",
          "Credits and grades 6 credit points can be earned.",
          "Frequency of the The module is offered every winter semester.",
          "module",
          "workload",
          "180 hours",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.title).toBe("Data Systems: Design and Testing");
    expect(result.fields.contents).toContain("task queues");
    expect(result.fields.contents).toContain("contents are arranged");
    expect(result.fields.contents).not.toContain("project work");
    expect(result.fields.learningOutcomes).toContain(
      "deterministic schedulers",
    );
    expect(result.fields.languages).toEqual(["German or English"]);
    expect(result.fields.credits).toMatchObject({ value: "6", system: "CP" });
    const period = "The module is offered every winter semester.";
    expect(result.fields.period).toBe(period);
    expect(result.fragments.filter((f) => f.field === "period")).toMatchObject([
      {
        text: period,
        locator: {
          page: 2,
          section: "Frequency of the",
          selector: null,
          startOffset: 0,
          endOffset: period.length,
        },
      },
    ]);
    expect(
      result.fragments.find((f) => f.field === "credits")?.locator.page,
    ).toBe(2);
    expect(result.fragments.find((f) => f.field === "title")?.text).toBe(
      result.fields.title,
    );
    expect(allExtractedText(result)).not.toMatch(/Hidden|example[.]test/);
  });

  it("keeps plural Contents separate and ignores negated language and prose", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "Module name: Fictional Systems: part two",
          "Module number: EXAMPLE",
          "Qualification goals Students describe a system.",
          "Contents The module covers distributed systems.",
          "Teaching and learning methods",
          "The teaching language is not English.",
          "Credits and grades are discussed in class.",
          "Frequency of the exercises depends on demand.",
        ],
      ],
    });
    const { fields } = await extractDocument(
      { bytes },
      tuDresdenExtractionProfile,
    );
    expect(fields.title).toBe("Fictional Systems: part two");
    expect(fields.learningOutcomes).toContain("describe a system");
    expect(fields.contents).toBe("The module covers distributed systems.");
    expect(fields.languages).toEqual([]);
    expect(fields.period).toBeNull();
    expect(fields.credits).toBeNull();
  });
  it("uses the title columns and discards staff before ECTS in the current Erasmus list", async () => {
    const listPdf = buildSyntheticPdf({
      author: "Hidden Synthetic PDF Author",
      pages: [
        [
          "Module name (English) Modulname (Deutsch) Module Code Responsible Lecturer ECTS Level Language",
          "Systems Workshop Systemwerkstatt INF-25-Ba-SW Prof. Hidden Staff One 6 Bachelor, Master GER / ENG SELMA1",
        ],
        [
          "INF-25-Ba-DB Hidden Staff Two 5 Bachelor ENG SELMA2",
          "Networks Netzwerke INF-25-Ba-NET Hidden Staff Three 4 Bachelor SELMA3",
        ],
      ],
    });

    const result = await parseTuDresdenErasmusListPdf(listPdf);
    expect(result.droppedMetadataCount).toBe(1);
    expect(
      result.modules.map(({ code, title, credits, languages }) => ({
        code,
        title,
        credits,
        languages,
      })),
    ).toEqual([
      {
        code: "INF-25-Ba-SW",
        title: "Systems Workshop Systemwerkstatt",
        credits: "6",
        languages: ["GER", "ENG"],
      },
      {
        code: "INF-25-Ba-DB",
        title: "INF-25-Ba-DB",
        credits: "5",
        languages: ["ENG"],
      },
      {
        code: "INF-25-Ba-NET",
        title: "Networks Netzwerke",
        credits: "4",
        languages: [],
      },
    ]);
    expect(JSON.stringify(result)).not.toContain("Hidden");
  });

  it("parses Erasmus list PDFs preserving GER/ENG without lecturers, and extracts module PDFs with legal note intact", async () => {
    const incomingLinks = parseTuDresdenIncomingHtml(
      `<a href="/ing/informatik/ressourcen/dateien/studium/internationales/2026-2027-WiSe-Erasmusmodule-Bachelor.pdf">Bachelor's level</a>
       <a href="/ing/informatik/ressourcen/dateien/studium/internationales/2026-2027-WiSe-Erasmusmodule-Master.pdf">Master's level</a>`,
    );
    expect(incomingLinks).toHaveLength(2);

    const listPdf = buildSyntheticPdf({
      author: "Hidden TUD List Author",
      pages: [
        [
          "Module Code Title ECTS Level Language Responsible Lecturer",
          "INF-25-Ba-ST Software Technology 6 Bachelor GER Prof. Hidden German Lead",
          "INF-25-Ma-FSA-SE Formal Software Engineering 6 Bachelor, Master ENG Prof. Hidden English Lead",
          "INF-25-Ba-Lab Systems Lab 4 Bachelor GER / ENG Dr. Hidden Lab Lead",
        ],
      ],
    });
    const listParsed = await parseTuDresdenErasmusListPdf(listPdf);
    expect(listParsed.droppedMetadataCount).toBe(1);
    expect(listParsed.modules).toEqual([
      {
        code: "INF-25-Ba-ST",
        title: "Software Technology",
        credits: "6",
        level: "Bachelor",
        languages: ["GER"],
        guideUrl:
          "https://tu-dresden.de/ing/informatik/ressourcen/dateien/studium/modulbeschreibungen/inf-25/en/INF-25-Ba-ST.pdf",
      },
      {
        code: "INF-25-Ma-FSA-SE",
        title: "Formal Software Engineering",
        credits: "6",
        level: "Bachelor, Master",
        languages: ["ENG"],
        guideUrl:
          "https://tu-dresden.de/ing/informatik/ressourcen/dateien/studium/modulbeschreibungen/inf-25/en/INF-25-Ma-FSA-SE.pdf",
      },
      {
        code: "INF-25-Ba-Lab",
        title: "Systems Lab",
        credits: "4",
        level: "Bachelor",
        languages: ["GER", "ENG"],
        guideUrl:
          "https://tu-dresden.de/ing/informatik/ressourcen/dateien/studium/modulbeschreibungen/inf-25/en/INF-25-Ba-Lab.pdf",
      },
    ]);
    const listJson = JSON.stringify(listParsed.modules);
    expect(listJson).not.toContain("Hidden German Lead");
    expect(listJson).not.toContain("Hidden English Lead");
    expect(listJson).not.toContain("Hidden Lab Lead");

    const modulePdf = buildSyntheticPdf({
      author: "Hidden TUD Module Author",
      pages: [
        [
          "Only the german version of the module description as part of the study regulations is legally binding.",
          "Module number: INF-25-Ma-FSA-SE",
          "Module name: Software Engineering",
          "Responsible lecturer: Prof. Dr. Hidden Dresden, hidden.dresden@tu-dresden.test",
          "Qualification objectives",
          "Students acquire rigorous methods for formal specification and verification.",
          "Content",
          "Model checking, deductive verification and automated test generation.",
          "Teaching and learning methods",
          "The language of instruction for the lectures and exercises is English.",
          "Credit points and grades",
          "6 credit points",
          "Module frequency: Winter semester",
        ],
      ],
    });

    const extracted = await extractDocument(
      { bytes: modulePdf },
      tuDresdenExtractionProfile,
    );
    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.fields.code).toBe("INF-25-Ma-FSA-SE");
    expect(extracted.fields.credits).toEqual({
      value: "6",
      system: "CP",
      raw: "6 credit points",
    });
    expect(extracted.fields.languages).toEqual(["English"]);
    expect(extracted.pii.breakdown.metadata).toBe(1);
    expect(extracted.pii.totalRemoved).toBeGreaterThanOrEqual(2);

    const text = allExtractedText(extracted);
    expect(text).toContain("Only the german version of the module description");
    expect(text).not.toContain("Hidden TUD Module Author");
    expect(text).not.toContain("Hidden Dresden");
    expect(text).not.toContain("hidden.dresden@tu-dresden.test");

    // German-taught module keeps `GER` as structured language data (AR-12).
    const germanPdf = buildSyntheticPdf({
      pages: [
        [
          "Module number: INF-25-Ba-ST",
          "Module name: Softwaretechnologie",
          "Language: GER",
          "Credit points and grades: 6 credit points",
          "Content",
          "Objektorientierte Modellierung und Entwurfsmuster.",
        ],
      ],
    });
    const germanRes = await extractDocument(
      { bytes: germanPdf },
      tuDresdenExtractionProfile,
    );
    expect(germanRes.fields.languages).toEqual(["GER"]);
    expect(germanRes.fields.credits).toEqual({
      value: "6",
      system: "CP",
      raw: "6 credit points",
    });
    expect(germanRes.qualityReport.needsReview).toBe(false);

    // Live 2-column TU Dresden PDF layout (space-delimited labels, hyphenated heading, wrapped language sentence).
    const liveTwoColPdf = buildSyntheticPdf({
      author: "Hidden Live TUD Author",
      pages: [
        [
          "Only the german version of the module description as part of the study regulations is legally binding.",
          "Module name Synthetic Distributed Platforms",
          "Module number INF-25-Ma-SYN-DP",
          "Responsible Prof. Dr. Hidden Dresden Professor",
          "lecturer hidden.professor@tu-dresden.test",
          "Qualification objec- Students are able to design scalable distributed platforms",
          "tives and evaluate fault tolerance mechanisms.",
          "Content The module covers consensus protocols, replication and observability.",
          "Teaching and The module comprises 2 SWS lectures. The language of instruction for the lectures and exercises is",
          "learning methods English.",
          "Credit points and 6 credit points can be earned through the module.",
          "Module frequency The module is offered every winter semester.",
        ],
      ],
    });
    const liveTudRes = await extractDocument(
      { bytes: liveTwoColPdf },
      tuDresdenExtractionProfile,
    );
    expect(liveTudRes.qualityReport.needsReview).toBe(false);
    expect(liveTudRes.qualityReport.missingFields).toEqual([]);
    expect(liveTudRes.fields.code).toBe("INF-25-Ma-SYN-DP");
    expect(liveTudRes.fields.title).toBe("Synthetic Distributed Platforms");
    expect(liveTudRes.fields.credits).toMatchObject({
      value: "6",
      system: "CP",
    });
    expect(liveTudRes.fields.period).toContain("winter semester");
    expect(liveTudRes.fields.languages).toEqual(["English"]);
    expect(liveTudRes.fields.learningOutcomes).toContain("fault tolerance");
    expect(liveTudRes.fields.contents).toContain("consensus protocols");
    const liveTudText = allExtractedText(liveTudRes);
    expect(liveTudText).toContain(
      "Only the german version of the module description",
    );
    expect(liveTudText).not.toContain("Hidden Live TUD Author");
    expect(liveTudText).not.toContain("Hidden Dresden Professor");
    expect(liveTudText).not.toContain("hidden.professor@tu-dresden.test");
  });
});

describe("FU-09 · Politecnico di Milano connector (polimi-scheda-html)", () => {
  it("strips Lecturer(s)/RicercaPerDocentiPublic.do, skips www4.ceda.polimi.it links, keeps CFU exact, and normalizes footer dates (AR-13)", async () => {
    const manifestoHtml = `<table>
      <tr><th>Code</th><th>Course</th><th>Credits</th><th>Period</th><th>Lecturer(s)</th></tr>
      <tr>
        <td>054443</td>
        <td><a href="/schedaincarico/controller/scheda_pubblica/SchedaPublic.do?c_classe=1001&amp;lang=EN">SOFTWARE ENGINEERING 2</a></td>
        <td>5.0</td>
        <td>1st semester</td>
        <td><a href="/manifesti/RicercaPerDocentiPublic.do?id=99">Prof. Hidden PoliMi</a></td>
      </tr>
      <tr>
        <td>054499</td>
        <td><a href="https://www4.ceda.polimi.it/schedaincarico/SchedaPublic.do?c_classe=9999">LEGACY BLOCKED COURSE</a></td>
        <td>5.0</td>
        <td>1st semester</td>
        <td>Prof. Hidden Legacy</td>
      </tr>
    </table>`;

    const manifesto = parsePolimiManifestoHtml(manifestoHtml);
    expect(manifesto.droppedTeacherCells).toBeGreaterThanOrEqual(2);
    expect(manifesto.skippedBlockedLinks).toBe(1);
    expect(manifesto.guides).toEqual([
      {
        code: "054443",
        title: "SOFTWARE ENGINEERING 2",
        credits: "5.0",
        period: "1st semester",
        guideUrl:
          "https://onlineservices.polimi.it/schedaincarico/controller/scheda_pubblica/SchedaPublic.do?c_classe=1001&lang=EN",
      },
    ]);
    expect(JSON.stringify(manifesto.guides)).not.toContain("Hidden PoliMi");
    expect(JSON.stringify(manifesto.guides)).not.toContain(
      "www4.ceda.polimi.it",
    );

    const makeScheda = (footerDate: string, withTitle = true) =>
      utf8(`<!doctype html><html><body><main>
        <h1>SOFTWARE ENGINEERING 2</h1>
        <table>
          <tr><th>ID Code</th><td>054443</td></tr>
          ${withTitle ? "<tr><th>Course Title</th><td>SYNTHETIC MODULE</td></tr>" : ""}
          <tr><th>Credits (CFU / ECTS)</th><td>5.0 / 5.00</td></tr>
          <tr><th>Period</th><td>1st semester</td></tr>
          <tr><th>Lecturers: Titolare (Co-titolari)</th><td><a href="https://onlineservices.polimi.it/RicercaPerDocentiPublic.do?id=99">Prof. Hidden Titolare (Dr. Hidden Cotitolare)</a></td></tr>
        </table>
        <h2>Expected learning outcomes</h2>
        <p>Design distributed architectures and apply verification workflows.</p>
        <h2>Topics</h2>
        <p>Requirements engineering, architectural styles, testing and DevOps.</p>
        <h2>Information in English to support internationalization</h2>
        <p>Course offered in English.</p>
        <p>Print date: ${footerDate}</p>
      </main>
      <footer>Politecnico di Milano - ${footerDate}</footer>
      </body></html>`);

    const day1 = makeScheda("30/11/2026");
    const day2 = makeScheda("01/12/2026");

    const fp1 = await computeFingerprints(
      {
        bytes: day1,
        contentType: "text/html; charset=utf-8",
        url: "https://onlineservices.polimi.it/scheda/054443",
      },
      polimiHtmlNormalizer,
    );
    const fp2 = await computeFingerprints(
      {
        bytes: day2,
        contentType: "text/html; charset=utf-8",
        url: "https://onlineservices.polimi.it/scheda/054443",
      },
      polimiHtmlNormalizer,
    );

    // Different raw bytes because of daily footer date, identical AR-13 normalized text hash!
    expect(fp1.fileSha256).not.toBe(fp2.fileSha256);
    expect(fp1.normalizedTextSha256).toBe(fp2.normalizedTextSha256);
    expect(fp1.normalizerVersion).toBe(polimiHtmlNormalizer.version);

    const headingOnly = await extractDocument(
      { bytes: makeScheda("30/11/2026", false) },
      polimiExtractionProfile,
    );
    expect(headingOnly.fields.title).toBeNull();
    expect(headingOnly.qualityReport.reasons).toEqual(["missing:title"]);
    expect(headingOnly.qualityReport.needsReview).toBe(true);

    const extracted = await extractDocument(
      { bytes: day1, contentType: "text/html; charset=utf-8" },
      polimiExtractionProfile,
    );
    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.fields.code).toBe("054443");
    expect(extracted.fields.title).toBe("SYNTHETIC MODULE");
    expect(extracted.fields.credits).toEqual({
      value: "5.0",
      system: POLIMI_CREDIT_SYSTEM,
      raw: "5.0 / 5.00",
    });
    expect(extracted.fields.languages).toEqual(["English"]);
    expect(extracted.fields.learningOutcomes).toContain(
      "distributed architectures",
    );
    expect(extracted.fields.contents).toContain("architectural styles");

    const serialized = allExtractedText(extracted);
    expect(serialized).not.toContain("Hidden Titolare");
    expect(serialized).not.toContain("Hidden Cotitolare");
    expect(serialized).not.toContain("RicercaPerDocentiPublic.do");
    expect(serialized).not.toContain("30/11/2026");

    // Live Polimi Manifesto with empty icon link + live BoxInfoCard / TitleInfoCard / polifooter SchedaPublic layout.
    const liveManifestoHtml = `<table>
      <tr>
        <th>Code</th><th>SSD</th><th>Course Title</th><th>Period</th><th>CFU</th>
      </tr>
      <tr>
        <td>088983</td>
        <td>MATH-06/A</td>
        <td><a href="/manifesti/manifesti/controller/ManifestoPublic.do?EVN_DETTAGLIO_RIGA_MANIFESTO=evento&amp;codDescr=088983"></a>SYNTHETIC OPERATIONS RESEARCH</td>
        <td>1st sem</td>
        <td>5.0</td>
      </tr>
    </table>`;
    const liveManifesto = parsePolimiManifestoHtml(liveManifestoHtml);
    expect(liveManifesto.guides).toEqual([
      {
        code: "088983",
        title: "SYNTHETIC OPERATIONS RESEARCH",
        credits: "5.0",
        period: "1st sem",
        guideUrl:
          "https://onlineservices.polimi.it/manifesti/manifesti/controller/ManifestoPublic.do?EVN_DETTAGLIO_RIGA_MANIFESTO=evento&codDescr=088983",
      },
    ]);

    const makeLiveScheda = (footerDate: string) =>
      utf8(`<!doctype html><html><body>
        <table class="BoxInfoCard">
          <tr><td>Course</td><td>088983 - SYNTHETIC OPERATIONS RESEARCH</td></tr>
          <tr><td>Cfu</td><td>5.00</td><td>Type of Course</td><td>Mono-Disciplinary Course</td></tr>
          <tr><td>Lecturers: Titolare (Co-titolari)</td><td>Prof. Hidden Live Polimi</td></tr>
        </table>
        <table class="BodyInfoCard"><tr><td class="TitleInfoCard">Goals</td></tr></table>
        <table class="BoxInfoCard"><tr><td>Synthetic optimization models and linear programming.</td></tr></table>
        <table class="BodyInfoCard"><tr><td class="TitleInfoCard">Expected learning outcomes</td></tr></table>
        <table class="BoxInfoCard"><tr><td>Formulate mixed-integer linear programs accurately.</td></tr></table>
        <table class="BodyInfoCard"><tr><td class="TitleInfoCard">Topics</td></tr></table>
        <table class="BoxInfoCard"><tr><td>Simplex method, duality and network flows.</td></tr></table>
        <table class="BodyInfoCard"><tr><td class="TitleInfoCard">Information in English to support internationalization</td></tr></table>
        <table class="BoxInfoCard"><tr><td><div>Course offered in<br/>English</div></td></tr></table>
        <table class="polifooter"><tr><td>schedaincarico</td><td>${footerDate}</td></tr></table>
      </body></html>`);

    const liveDay1 = makeLiveScheda("09/12/2026");
    const liveDay2 = makeLiveScheda("10/12/2026");
    const liveFp1 = await computeFingerprints(
      {
        bytes: liveDay1,
        contentType: "text/html; charset=utf-8",
        url: "https://onlineservices.polimi.it/scheda/088983",
      },
      polimiHtmlNormalizer,
    );
    const liveFp2 = await computeFingerprints(
      {
        bytes: liveDay2,
        contentType: "text/html; charset=utf-8",
        url: "https://onlineservices.polimi.it/scheda/088983",
      },
      polimiHtmlNormalizer,
    );
    expect(liveFp1.fileSha256).not.toBe(liveFp2.fileSha256);
    expect(liveFp1.normalizedTextSha256).toBe(liveFp2.normalizedTextSha256);

    const livePolimiRes = await extractDocument(
      { bytes: liveDay1, contentType: "text/html; charset=utf-8" },
      polimiExtractionProfile,
    );
    expect(livePolimiRes.qualityReport.needsReview).toBe(false);
    expect(livePolimiRes.fields.code).toBe("088983");
    expect(livePolimiRes.fields.title).toBe("SYNTHETIC OPERATIONS RESEARCH");
    expect(livePolimiRes.fields.credits).toEqual({
      value: "5.00",
      system: POLIMI_CREDIT_SYSTEM,
      raw: "5.00",
    });
    expect(livePolimiRes.fields.languages).toEqual(["English"]);
    expect(livePolimiRes.fields.learningOutcomes).toContain("linear programs");
    expect(livePolimiRes.fields.contents).toContain("network flows");
    const livePolimiText = allExtractedText(livePolimiRes);
    expect(livePolimiText).not.toContain("Hidden Live Polimi");
    expect(livePolimiText).not.toContain("09/12/2026");
  });
});

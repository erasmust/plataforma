import type { Db } from "@ea/db";
import { fileKeyOf } from "@ea/files";
import { describe, expect, it, vi } from "vitest";
import { buildSyntheticPdf } from "../extraction/test-pdf.ts";
import { type FetchLike, fetchSource } from "../fetcher.ts";
import { politeHttpRequest } from "../http-polite.ts";
import { RAW_BYTES_NORMALIZER_VERSION } from "../normalizer.ts";
import { mayRecheckOriginal } from "../purge-originals.ts";
import { HostRateLimiter } from "../rate-limiter.ts";
import {
  type CaptureRecord,
  getLatestContentCapture,
  getSourceById,
  type SourceRecord,
} from "../repository.ts";
import { RobotsCache } from "../robots.ts";
import { capture, fetchAttempt, source } from "../schema.ts";
import {
  buildUrjcGuideUrl,
  discoverUrjcGuides,
  fetchUrjcGuide,
  URJC_NORMALIZER_VERSION,
} from "./urjc.ts";

vi.mock("@ea/audit", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("../purge-originals.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../purge-originals.ts")>()),
  mayRecheckOriginal: vi.fn(),
}));
vi.mock("../repository.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../repository.ts")>()),
  getSourceById: vi.fn(),
  getLatestContentCapture: vi.fn().mockResolvedValue(null),
}));

const baseUrl = "https://guides.example.test/guides";
const canonicalUrl = buildUrjcGuideUrl({
  baseUrl,
  academicYear: "2026-27",
  planCode: "9900",
  subjectCode: "9900001",
});
const guidePdf = Buffer.from(
  buildSyntheticPdf({ pages: [["IV.-Contents", "Synthetic academic text."]] }),
);
const reservation = '<html><meta name="tdm-reservation" content="1"></html>';
const directoryUrl = `${baseUrl}/`;
const endpointUrl = `${baseUrl}/pdfGuia.jsp`;
const robotsUrl = "https://guides.example.test/robots.txt";

function withXrefStream(): Buffer<ArrayBuffer> {
  const classic = guidePdf.toString("latin1");
  const tableOffset = classic.indexOf("\nxref\n") + 1;
  const prefix = Buffer.from(
    classic.slice(0, tableOffset).replace("%PDF-1.4", "%PDF-1.5"),
    "latin1",
  );
  const entries = [
    ...classic.slice(tableOffset).matchAll(/^(\d{10}) (\d{5}) ([nf]) /gm),
  ];
  const streamId = entries.length;
  const stream = Buffer.alloc((streamId + 1) * 7);
  for (const [index, [, offset, generation, type]] of entries.entries()) {
    stream[index * 7] = type === "n" ? 1 : 0;
    stream.writeUInt32BE(Number(offset), index * 7 + 1);
    stream.writeUInt16BE(Number(generation), index * 7 + 5);
  }
  stream[streamId * 7] = 1;
  stream.writeUInt32BE(tableOffset, streamId * 7 + 1);
  return Buffer.concat([
    prefix,
    Buffer.from(
      `${streamId} 0 obj\n<< /Type /XRef /Size ${streamId + 1} /W [1 4 2] /Root 1 0 R /Length ${stream.length} >>\nstream\n`,
    ),
    stream,
    Buffer.from(`\nendstream\nendobj\nstartxref\n${tableOffset}\n%%EOF\n`),
  ]);
}

function unreadBodyResponse(status: number, headers: Record<string, string>) {
  const pull = vi.fn();
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>(
    { pull, cancel },
    { highWaterMark: 0 },
  );
  return { response: new Response(body, { status, headers }), pull, cancel };
}

function setup(
  url: string,
  respond: (url: string) => Response,
  robots = () => new Response(null, { status: 404 }),
) {
  const src = {
    id: "synthetic-source",
    url,
    status: "active",
    tdmReservation: "unknown",
    minIntervalSeconds: 10,
  } as SourceRecord;
  vi.mocked(getSourceById).mockResolvedValue(src);
  vi.mocked(getLatestContentCapture).mockResolvedValue(null);

  const attempts = vi.fn();
  const captures = vi.fn();
  const sourceUpdates = vi.fn();
  const executor = {
    select: (columns: unknown) => ({
      from: (table: unknown) => ({
        where: () => ({
          for: async (strength: string) => {
            expect(columns).toEqual({ id: source.id });
            expect(table).toBe(source);
            expect(strength).toBe("key share");
            return [{ id: src.id }];
          },
        }),
      }),
    }),
    insert: vi.fn((table: unknown) => ({
      values:
        table === capture
          ? (values: unknown) => {
              captures(values);
              return { returning: async () => [{ id: "synthetic-capture" }] };
            }
          : table === fetchAttempt
            ? attempts
            : vi.fn(() => {
                throw new Error("unexpected insert");
              }),
    })),
    update: vi.fn(() => ({
      set: (values: unknown) => {
        sourceUpdates(values);
        return { where: async () => undefined };
      },
    })),
    execute: vi.fn(),
  };
  const db = {
    ...executor,
    transaction: (run: (tx: typeof executor) => unknown) => run(executor),
  } as unknown as Db;
  const put = vi.fn(async (bytes: Uint8Array) => fileKeyOf(bytes, "captures"));
  const fetchFn = vi.fn<FetchLike>(async (url) =>
    String(url).endsWith("/robots.txt") ? robots() : respond(String(url)),
  );
  let time = 0;
  const now = () => time;
  const sleep = async (ms: number) => {
    time += ms;
  };
  const options = {
    db,
    fetchFn,
    files: { put, get: vi.fn(), exists: vi.fn() },
    lookupAddresses: async () => ["93.184.216.34"],
    robotsCache: new RobotsCache({ now }),
    rateLimiter: new HostRateLimiter({ now, sleep }),
    now,
    sleep,
  };
  return { src, options, attempts, captures, sourceUpdates, put, fetchFn };
}

function requests(transport: ReturnType<typeof setup>) {
  return transport.fetchFn.mock.calls
    .map(([url, init]) => [String(url), init?.method])
    .filter(([url]) => url !== robotsUrl);
}

describe.each([
  { method: "GET", url: `${baseUrl}/legacy.pdf` },
  { method: "POST", url: canonicalUrl },
])("FU-01 $method guide transport", ({ method, url }) => {
  it.each([
    ["empty body", 200, ""],
    ["whitespace", 200, " \r\n\t "],
    ["HTML pretending to be PDF", 200, "<html>%PDF-1.4\n</html>"],
    ["PDF header alone", 200, "%PDF-1.4\n"],
    ["truncated PDF", 200, guidePdf.subarray(0, -6)],
    [
      "PDF with an invalid cross-reference offset",
      200,
      Buffer.from(
        guidePdf.toString("latin1").replace(/startxref\n\d+/, "startxref\n0"),
        "latin1",
      ),
    ],
    [
      "PDF with startxref pointing to the catalog",
      200,
      Buffer.from(
        guidePdf.toString("latin1").replace(/startxref\n\d+/, "startxref\n9"),
        "latin1",
      ),
    ],
    [
      "xref table whose subsection is missing an entry",
      200,
      Buffer.from(
        guidePdf
          .toString("latin1")
          .replace(
            /\nxref\n0 (\d+)/,
            (_text, count) => `\nxref\n0 ${Number(count) + 1}`,
          ),
        "latin1",
      ),
    ],
    [
      "PDF with XRef type in a dictionary string",
      200,
      Buffer.from(
        withXrefStream()
          .toString("latin1")
          .replace("/Type /XRef", "/Other (/Type /XRef)"),
        "latin1",
      ),
    ],
    [
      "malformed PDF with trailer",
      200,
      "%PDF-1.4\nxref\nstartxref\n9\n%%EOF\n",
    ],
    [
      "PDF with no normalizable text",
      200,
      Buffer.from(buildSyntheticPdf({ pages: [[]] })),
    ],
    ["partial content with a complete PDF payload", 206, guidePdf],
  ] as const)(
    "rejects %s before persisting a capture",
    async (_label, status, body) => {
      const transport = setup(
        url,
        () =>
          new Response(body, {
            status,
            headers: { "content-type": "application/pdf" },
          }),
      );

      const result = await fetchUrjcGuide(transport.src, {
        ...transport.options,
        sessionCookie: "JSESSIONID=SYNTHETIC",
      });

      expect(transport.fetchFn.mock.calls.at(-1)?.[1]?.method).toBe(method);
      expect(result).toMatchObject({
        outcome: "failed",
        httpStatus: status,
        captureId: null,
        storedNewCapture: false,
        fileKey: null,
        normalizedTextSha256: null,
      });
      expect(transport.captures).not.toHaveBeenCalled();
      expect(transport.put).not.toHaveBeenCalled();
      expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          outcome: "failed",
          httpStatus: status,
          errorCode: "INVALID_GUIDE_PDF",
          captureId: null,
        }),
      );
    },
  );

  it("accepts a complete PDF with a generic binary MIME", async () => {
    const transport = setup(
      url,
      () =>
        new Response(guidePdf, {
          headers: { "content-type": "application/octet-stream" },
        }),
    );
    const result = await fetchUrjcGuide(transport.src, {
      ...transport.options,
      sessionCookie: "JSESSIONID=SYNTHETIC",
    });
    expect(result).toMatchObject({
      outcome: "downloaded",
      storedNewCapture: true,
      normalizerVersion: URJC_NORMALIZER_VERSION,
    });
    expect(result.normalizedTextSha256).not.toBe(result.fileSha256);
    expect(transport.put).toHaveBeenCalledExactlyOnceWith(
      new Uint8Array(guidePdf),
      { space: "captures" },
    );
  });

  it("accepts a structurally valid cross-reference stream", async () => {
    const transport = setup(url, () => new Response(withXrefStream()));
    const result = await fetchUrjcGuide(transport.src, {
      ...transport.options,
      sessionCookie: "JSESSIONID=SYNTHETIC",
    });
    expect(result).toMatchObject({
      outcome: "downloaded",
      normalizerVersion: URJC_NORMALIZER_VERSION,
    });
    expect(transport.put).toHaveBeenCalledOnce();
  });

  it("records a reservation in mislabeled partial content before PDF validation", async () => {
    const transport = setup(
      url,
      () =>
        new Response(reservation, {
          status: 206,
          headers: { "content-type": "application/pdf" },
        }),
    );
    const result = await fetchUrjcGuide(transport.src, {
      ...transport.options,
      sessionCookie: "JSESSIONID=SYNTHETIC",
    });
    expect(result).toMatchObject({
      outcome: "reserved",
      httpStatus: 206,
      fileKey: null,
    });
    expect(transport.sourceUpdates).toHaveBeenCalledWith({
      tdmReservation: "reserved",
    });
    expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        outcome: "reserved",
        errorCode: "TDM_RESERVED",
      }),
    );
    expect(transport.put).not.toHaveBeenCalled();
  });
});

it.each([
  [
    "HTTP header",
    () => new Response(null, { headers: { "tdm-reservation": "1" } }),
  ],
  ["HTML meta without MIME", () => new Response(Buffer.from(reservation))],
  [
    "HTML meta after a PDF header with a misleading MIME",
    () =>
      new Response(`%PDF-1.4\n${reservation}`, {
        headers: { "content-type": "application/pdf" },
      }),
  ],
] as const)(
  "records the bootstrap reservation signaled by %s and skips POST",
  async (_label, response) => {
    const transport = setup(canonicalUrl, response);
    const result = await fetchUrjcGuide(transport.src, transport.options);

    expect(
      transport.fetchFn.mock.calls.map(([url, init]) => [url, init?.method]),
    ).toEqual([
      ["https://guides.example.test/robots.txt", "GET"],
      [`${baseUrl}/`, "GET"],
    ]);
    expect(result).toMatchObject({
      outcome: "reserved",
      storedNewCapture: true,
      httpStatus: 200,
      fileKey: null,
    });
    expect(transport.sourceUpdates).toHaveBeenCalledWith({
      tdmReservation: "reserved",
    });
    expect(transport.captures).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: "reserved",
        sourceUrl: canonicalUrl,
        fileKey: null,
      }),
    );
    expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        outcome: "reserved",
        targetUrl: `${baseUrl}/`,
        captureId: result.captureId,
        errorCode: "TDM_RESERVED",
      }),
    );
    expect(transport.put).not.toHaveBeenCalled();
  },
);

it("applies the blocked-host list before the URJC bootstrap", async () => {
  const transport = setup(canonicalUrl, () => new Response(null));
  const result = await fetchUrjcGuide(transport.src, {
    ...transport.options,
    blockedHosts: ["guides.example.test"],
  });
  expect(result).toMatchObject({ outcome: "failed", attempts: 0 });
  expect(transport.fetchFn).not.toHaveBeenCalled();
  expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ errorCode: "BLOCKED_HOST" }),
  );
});

it("retains raw-byte fallback for a source without the guide PDF guard", async () => {
  const transport = setup(
    `${baseUrl}/other.pdf`,
    () => new Response("%PDF-1.4\n"),
  );
  const result = await fetchSource({
    ...transport.options,
    sourceId: transport.src.id,
  });
  expect(result).toMatchObject({
    outcome: "downloaded",
    normalizerVersion: RAW_BYTES_NORMALIZER_VERSION,
  });
  expect(result.normalizedTextSha256).toBe(result.fileSha256);
});

it.each([302, 404, 429, 503])(
  "stops the canonical POST on a TDM header with HTTP %s, without reading the body",
  async (status) => {
    const veto = unreadBodyResponse(status, {
      "tdm-reservation": "1",
      location: `${baseUrl}/other.pdf`,
    });
    const transport = setup(canonicalUrl, () => veto.response);
    const result = await fetchUrjcGuide(transport.src, {
      ...transport.options,
      sessionCookie: "JSESSIONID=SYNTHETIC",
    });

    expect(requests(transport)).toEqual([[endpointUrl, "POST"]]);
    expect(veto.pull).not.toHaveBeenCalled();
    expect(veto.cancel).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      outcome: "reserved",
      httpStatus: status,
      attempts: 1,
    });
    expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        errorCode: "TDM_RESERVED",
        targetUrl: endpointUrl,
      }),
    );
    expect(transport.put).not.toHaveBeenCalled();
  },
);

it("honors a 304 TDM header before reusing a previous GET capture", async () => {
  const url = `${baseUrl}/legacy.pdf`;
  const transport = setup(
    url,
    () =>
      new Response(null, {
        status: 304,
        headers: { "tdm-reservation": "1" },
      }),
  );
  vi.mocked(getLatestContentCapture).mockResolvedValue({
    id: "previous",
    etag: '"previous"',
    fileKey: "captures/previous",
  } as CaptureRecord);

  const result = await fetchUrjcGuide(transport.src, transport.options);

  expect(
    new Headers(transport.fetchFn.mock.calls.at(-1)?.[1]?.headers).get(
      "if-none-match",
    ),
  ).toBe('"previous"');
  expect(transport.sourceUpdates).toHaveBeenCalledWith({
    tdmReservation: "reserved",
  });
  expect(result).toMatchObject({
    outcome: "reserved",
    captureId: "synthetic-capture",
    fileKey: null,
    httpStatus: 304,
  });
  expect(transport.put).not.toHaveBeenCalled();
});

it("stops the session bootstrap on the reserve header of a redirect response", async () => {
  const veto = unreadBodyResponse(302, {
    "tdm-reservation": "1",
    location: `${baseUrl}/other`,
  });
  const transport = setup(canonicalUrl, () => veto.response);
  const result = await fetchUrjcGuide(transport.src, transport.options);

  expect(requests(transport)).toEqual([[directoryUrl, "GET"]]);
  expect(veto.pull).not.toHaveBeenCalled();
  expect(veto.cancel).toHaveBeenCalledOnce();
  expect(result).toMatchObject({
    outcome: "reserved",
    httpStatus: 302,
    attempts: 1,
  });
  expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      errorCode: "TDM_RESERVED",
      targetUrl: directoryUrl,
    }),
  );
});

it.each([canonicalUrl, `${baseUrl}/legacy.pdf`])(
  "stops before requesting %s when robots returns a TDM veto",
  async (url) => {
    const veto = unreadBodyResponse(503, { "tdm-reservation": "1" });
    const transport = setup(
      url,
      () => new Response(null),
      () => veto.response,
    );
    const result = await fetchUrjcGuide(transport.src, transport.options);

    expect(transport.fetchFn.mock.calls.map(([url]) => url)).toEqual([
      robotsUrl,
    ]);
    expect(veto.pull).not.toHaveBeenCalled();
    expect(veto.cancel).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      outcome: "reserved",
      httpStatus: 503,
      attempts: 1,
    });
    expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        errorCode: "TDM_RESERVED",
        targetUrl: robotsUrl,
      }),
    );
    expect(transport.put).not.toHaveBeenCalled();
  },
);

it.each([
  [
    "header on a redirect",
    () =>
      new Response(null, {
        status: 302,
        headers: {
          location: "https://foreign.example.test/",
          "tdm-reservation": "1",
        },
      }),
  ],
  [
    "meta with HTML MIME",
    () =>
      new Response(reservation, { headers: { "content-type": "text/html" } }),
  ],
  [
    "meta with misleading MIME",
    () =>
      new Response(reservation, {
        headers: { "content-type": "application/pdf" },
      }),
  ],
] as const)(
  "records the emitting bootstrap hop and real retry number for %s",
  async (_label, veto) => {
    const redirected = `${baseUrl}/veto;jsessionid=SYNTHETIC?token=SYNTHETIC#private`;
    let attempts = 0;
    const transport = setup(canonicalUrl, (url) => {
      if (url === directoryUrl) {
        attempts++;
        if (attempts === 1) return new Response(null, { status: 429 });
        return new Response(null, {
          status: 302,
          headers: { location: redirected },
        });
      }
      return veto();
    });

    const result = await fetchUrjcGuide(transport.src, transport.options);

    expect(requests(transport)).toEqual([
      [directoryUrl, "GET"],
      [directoryUrl, "GET"],
      [redirected, "GET"],
    ]);
    expect(result).toMatchObject({
      outcome: "reserved",
      attempts: 2,
      fileKey: null,
    });
    expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        targetUrl: `${baseUrl}/veto`,
        attemptNumber: 2,
        errorCode: "TDM_RESERVED",
      }),
    );
    expect(transport.captures).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sourceUrl: canonicalUrl, fileKey: null }),
    );
    expect(transport.put).not.toHaveBeenCalled();
  },
);

it.each([
  "https://foreign.example.test/guides/",
  "https://guides.example.test/guides-other/",
  "https://guides.example.test/guides/%2f..%2fother/",
])(
  "blocks a bootstrap redirect outside FU-01 scope to %s",
  async (location) => {
    const transport = setup(canonicalUrl, (url) =>
      url === directoryUrl
        ? new Response(null, { status: 302, headers: { location } })
        : new Response(guidePdf, {
            headers: { "set-cookie": "JSESSIONID=FOREIGN" },
          }),
    );
    const result = await fetchUrjcGuide(transport.src, transport.options);

    expect(requests(transport)).toEqual([[directoryUrl, "GET"]]);
    expect(result).toMatchObject({ outcome: "failed", attempts: 1 });
    expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ errorCode: "OUT_OF_SCOPE" }),
    );
    expect(transport.put).not.toHaveBeenCalled();
  },
);

it("does not follow a cross-origin 307 carrying the learned URJC session", async () => {
  const transport = setup(canonicalUrl, (url) =>
    url === directoryUrl
      ? new Response(null, {
          headers: { "set-cookie": "JSESSIONID=SYNTHETIC" },
        })
      : new Response(null, {
          status: 307,
          headers: {
            location: "https://foreign.example.test/guides/pdf?token=SECRET",
          },
        }),
  );
  const result = await fetchUrjcGuide(transport.src, transport.options);

  expect(requests(transport)).toEqual([
    [directoryUrl, "GET"],
    [endpointUrl, "POST"],
  ]);
  expect(
    new Headers(transport.fetchFn.mock.calls.at(-1)?.[1]?.headers).get(
      "cookie",
    ),
  ).toBe("JSESSIONID=SYNTHETIC");
  expect(result).toMatchObject({ outcome: "failed", attempts: 1 });
  expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      errorCode: "OUT_OF_SCOPE",
      targetUrl: "https://foreign.example.test/guides/pdf",
    }),
  );
});

it("keeps plan discovery bootstrap within the FU-01 portal", async () => {
  const transport = setup(
    canonicalUrl,
    () =>
      new Response(null, {
        status: 302,
        headers: {
          location: "https://foreign.example.test/guides/",
          "set-cookie": "JSESSIONID=SYNTHETIC",
        },
      }),
  );
  const result = await discoverUrjcGuides({
    ...transport.options,
    baseUrl,
    academicYear: "2026-27",
    planCode: "9900",
  });
  expect(requests(transport)).toEqual([[directoryUrl, "GET"]]);
  expect(result).toMatchObject({
    outcome: "failed",
    errorCode: "OUT_OF_SCOPE",
  });
});

it("keeps bootstrap within the registered source scope when the guide URL is overridden", async () => {
  const transport = setup(canonicalUrl, () => new Response(null));
  const result = await fetchUrjcGuide(transport.src, {
    ...transport.options,
    targetUrl: canonicalUrl.replace(
      "guides.example.test",
      "foreign.example.test",
    ),
  });
  expect(transport.fetchFn).not.toHaveBeenCalled();
  expect(result).toMatchObject({ outcome: "failed", attempts: 0 });
  expect(transport.attempts).toHaveBeenCalledWith(
    expect.objectContaining({ errorCode: "OUT_OF_SCOPE" }),
  );
});

it("distinguishes discarded download bytes from the retained original for unchanged text", async () => {
  const signed = (stamp: string) =>
    Buffer.from(
      buildSyntheticPdf({
        pages: [
          [
            "IV.-Contents",
            "Synthetic academic text.",
            `Fecha firma: 01-12-2026 10:00:${stamp} | Hash: deadbeef000000${stamp}`,
          ],
        ],
      }),
    );
  let bytes = signed("01");
  const firstKey = fileKeyOf(bytes, "captures");
  const transport = setup(canonicalUrl, () => new Response(bytes));
  const options = {
    ...transport.options,
    sessionCookie: "JSESSIONID=SYNTHETIC",
  };
  const first = await fetchUrjcGuide(transport.src, options);
  // A complete tie across normalizer versions must be checked against
  // the retained, eligible bytes before it can count as unchanged.
  vi.mocked(mayRecheckOriginal).mockResolvedValueOnce(true);
  transport.options.files.get.mockResolvedValueOnce(bytes);
  const storedVersion = "urjc-guias-pdf-norm@1.3.0";
  vi.mocked(getLatestContentCapture).mockResolvedValue({
    id: first.captureId,
    fileKey: first.fileKey,
    fileSizeBytes: bytes.byteLength,
    fileSha256: first.fileSha256,
    normalizedTextSha256: first.normalizedTextSha256,
    normalizerVersion: storedVersion,
  } as CaptureRecord);
  bytes = signed("02");
  expect(fileKeyOf(bytes, "captures")).not.toBe(firstKey);

  const second = await fetchUrjcGuide(transport.src, options);
  expect(transport.options.files.get).toHaveBeenCalledExactlyOnceWith(firstKey);
  expect(first).toMatchObject({ outcome: "downloaded", fileKey: firstKey });
  expect(second).toMatchObject({
    outcome: "unchanged",
    captureId: first.captureId,
    fileKey: null,
    fileSha256: fileKeyOf(bytes, "captures").slice("captures/".length),
    normalizedTextSha256: first.normalizedTextSha256,
    normalizerVersion: URJC_NORMALIZER_VERSION,
    retainedOriginal: {
      fileKey: firstKey,
      fileSha256: first.fileSha256,
      normalizerVersion: storedVersion,
    },
  });
  bytes = signed("01");
  expect(await fetchUrjcGuide(transport.src, options)).toMatchObject({
    outcome: "unchanged",
    captureId: first.captureId,
    fileKey: firstKey,
    fileSha256: first.fileSha256,
    normalizerVersion: URJC_NORMALIZER_VERSION,
    retainedOriginal: second.retainedOriginal,
  });
  expect(transport.put).toHaveBeenCalledOnce();
});

describe("FU-01 tutoring coverage in AR-13 comparisons", () => {
  const partial = `${URJC_NORMALIZER_VERSION}+partial`;
  const guide = (hidden: string | null, visible = "dos") =>
    Buffer.from(
      buildSyntheticPdf({
        pages: [
          [
            "IV.-Contenidos",
            `Se resolverán ${visible} problemas.`,
            ...(hidden ? ["Tutoría", `Apoyo para ${hidden} proyectos.`] : []),
            "V.-Evaluación",
            "Se evaluará el informe.",
          ],
        ],
      }),
    );

  async function compare(
    before: string | null,
    after: string | null,
    options: {
      historical?: string;
      historicalText?: string;
      expired?: boolean;
      visible?: string;
    } = {},
  ) {
    const original = guide(before);
    let bytes = original;
    const transport = setup(canonicalUrl, () => new Response(bytes));
    const download = () =>
      fetchUrjcGuide(transport.src, {
        ...transport.options,
        sessionCookie: "JSESSIONID=SYNTHETIC",
      });
    const first = await download();
    expect(first).toMatchObject({
      outcome: "downloaded",
      normalizerVersion: before ? partial : URJC_NORMALIZER_VERSION,
    });
    vi.mocked(getLatestContentCapture).mockResolvedValue({
      id: first.captureId,
      sourceUrl: canonicalUrl,
      contentType: "application/pdf",
      fileKey: first.fileKey,
      fileSizeBytes: original.byteLength,
      fileSha256: first.fileSha256,
      normalizedTextSha256:
        options.historicalText ?? first.normalizedTextSha256,
      normalizerVersion: options.historical ?? first.normalizerVersion,
    } as CaptureRecord);
    vi.mocked(mayRecheckOriginal)
      .mockReset()
      .mockResolvedValue(!options.expired);
    transport.options.files.get.mockResolvedValue(original);
    transport.attempts.mockClear();
    // The portal signs every download, so the file is never the same.
    bytes = Buffer.concat([guide(after, options.visible), Buffer.from("\n")]);
    expect(bytes.equals(original)).toBe(false);
    const result = await download();
    return { first, result, transport };
  }

  it.each([
    [null, "tres"],
    ["tres", null],
    ["tres", "seis"],
  ] as const)(
    "rejects an equal text tie with a partial side (%#)",
    async (before, after) => {
      const { result, transport } = await compare(before, after);
      expect(result).toMatchObject({
        outcome: "failed",
        captureId: null,
        storedNewCapture: false,
      });
      expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          errorCode: "GUIDE_TEXT_INDETERMINATE",
          captureId: null,
        }),
      );
      expect(transport.options.files.get).not.toHaveBeenCalled();
      expect(transport.captures).toHaveBeenCalledOnce();
      expect(transport.put).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["is the same", {}, "unchanged"],
    ["has changed", { visible: "nueve" }, "downloaded"],
    ["cannot be compared", { expired: true }, "downloaded"],
  ] as const)(
    "reads the original again if an older connector read it and the guide %s",
    async (_case, options, outcome) => {
      const { first, result, transport } = await compare(null, null, {
        historical: "urjc-guias-pdf-norm@1.9.0",
        historicalText: "0".repeat(64),
        ...options,
      });
      expect(result).toMatchObject({
        outcome,
        storedNewCapture: outcome === "downloaded",
      });
      if (outcome === "unchanged")
        expect(result.captureId).toBe(first.captureId);
      expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ outcome }),
      );
    },
  );

  it.each([
    { historical: "urjc-guias-pdf-norm@1.4.0", expired: false },
    { historical: "urjc-guias-pdf-norm@1.5.0", expired: false },
    { historical: "urjc-guias-pdf-norm@1.6.0", expired: false },
    { historical: "urjc-guias-pdf-norm@1.6.0", expired: true },
    { historical: "urjc-guias-pdf-norm@1.6.0+partial", expired: false },
    { historical: "urjc-guias-pdf-norm@1.7.0", expired: false },
    { historical: "urjc-guias-pdf-norm@1.7.0", expired: true },
    { historical: "urjc-guias-pdf-norm@1.7.0+partial", expired: false },
    { historical: "urjc-guias-pdf-norm@1.8.0", expired: false },
    { historical: "urjc-guias-pdf-norm@1.8.0", expired: true },
    { historical: "urjc-guias-pdf-norm@1.8.0+partial", expired: false },
  ])(
    "rejects a historical tie for $historical (expired $expired)",
    async (options) => {
      // The historical digest is the same clean projection. An unmarked
      // historical capture does not establish that the original was complete.
      const { first, result, transport } = await compare("tres", null, options);
      expect(result).toMatchObject({
        outcome: "failed",
        storedNewCapture: false,
        captureId: null,
      });
      expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ errorCode: "GUIDE_TEXT_INDETERMINATE" }),
      );
      if (options.expired || options.historical.endsWith("+partial"))
        expect(transport.options.files.get).not.toHaveBeenCalled();
      else
        expect(transport.options.files.get).toHaveBeenCalledExactlyOnceWith(
          first.fileKey,
        );
      expect(transport.put).toHaveBeenCalledOnce();
      expect(transport.captures).toHaveBeenCalledOnce();
    },
  );

  it("preserves a visible academic change even with an unresolved tutoring label", async () => {
    const { first, result, transport } = await compare("tres", "tres", {
      visible: "cuatro",
    });
    expect(result).toMatchObject({
      outcome: "downloaded",
      storedNewCapture: true,
      normalizerVersion: partial,
    });
    expect(result.normalizedTextSha256).not.toBe(first.normalizedTextSha256);
    expect(transport.captures).toHaveBeenCalledTimes(2);
    expect(transport.put).toHaveBeenCalledTimes(2);
  });

  it.each([
    {
      name: "multi-word prose on same page (A -> B)",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:", hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: "Topografía de tres zonas.",
      after: "Topografía de seis zonas.",
    },
    {
      name: "multi-word prose on same page (B -> A)",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:", hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: "Topografía de seis zonas.",
      after: "Topografía de tres zonas.",
    },
    {
      name: "uppercase TOPOGRAFIA DE CAMPO vs CARTOGRAFIA DE CAMPO across page break (A -> B)",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:"] : []),
        ],
        [
          ...(hidden ? [hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: "TOPOGRAFIA DE CAMPO",
      after: "CARTOGRAFIA DE CAMPO",
    },
    {
      name: "uppercase CARTOGRAFIA DE CAMPO vs TOPOGRAFIA DE CAMPO across page break (B -> A)",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:"] : []),
        ],
        [
          ...(hidden ? [hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: "CARTOGRAFIA DE CAMPO",
      after: "TOPOGRAFIA DE CAMPO",
    },
    {
      name: "second synthetic uppercase passage across page break (A -> B)",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:"] : []),
        ],
        [
          ...(hidden ? [hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: "GEOMETRIA DESCRIPTIVA BASICA",
      after: "ANALISIS NUMERICO APLICADO",
    },
    {
      name: "second synthetic uppercase passage across page break (B -> A)",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:"] : []),
        ],
        [
          ...(hidden ? [hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: "ANALISIS NUMERICO APLICADO",
      after: "GEOMETRIA DESCRIPTIVA BASICA",
    },
    {
      name: "clean guide then uppercase hidden passage across page break",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:"] : []),
        ],
        [
          ...(hidden ? [hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: null,
      after: "TOPOGRAFIA DE CAMPO",
    },
    {
      name: "uppercase hidden passage then clean guide across page break",
      pages: (hidden: string | null) => [
        [
          "IV.-Contenidos",
          "Se resolverán dos problemas.",
          ...(hidden ? ["Tutor:"] : []),
        ],
        [
          ...(hidden ? [hidden] : []),
          "Tema siguiente.",
          "V.-Evaluación",
          "Se evaluará el informe.",
        ],
      ],
      before: "TOPOGRAFIA DE CAMPO",
      after: null,
    },
  ])(
    "marks AR-13 ties after bare Tutor: as indeterminate in both orders ($name)",
    async ({ pages, before, after }) => {
      const original = Buffer.from(buildSyntheticPdf({ pages: pages(before) }));
      const next = Buffer.from(buildSyntheticPdf({ pages: pages(after) }));
      expect(next.equals(original)).toBe(false);
      let bytes = original;
      const transport = setup(canonicalUrl, () => new Response(bytes));
      const download = () =>
        fetchUrjcGuide(transport.src, {
          ...transport.options,
          sessionCookie: "JSESSIONID=SYNTHETIC",
        });

      const first = await download();
      expect(first).toMatchObject({
        outcome: "downloaded",
        normalizerVersion: before ? partial : URJC_NORMALIZER_VERSION,
      });
      vi.mocked(getLatestContentCapture).mockResolvedValue({
        id: first.captureId,
        sourceUrl: canonicalUrl,
        contentType: "application/pdf",
        fileKey: first.fileKey,
        fileSizeBytes: original.byteLength,
        fileSha256: first.fileSha256,
        normalizedTextSha256: first.normalizedTextSha256,
        normalizerVersion: first.normalizerVersion,
      } as CaptureRecord);
      vi.mocked(mayRecheckOriginal).mockReset().mockResolvedValue(true);
      transport.options.files.get.mockResolvedValue(original);
      transport.attempts.mockClear();

      bytes = next;
      const second = await download();
      expect(second).toMatchObject({
        outcome: "failed",
        captureId: null,
        storedNewCapture: false,
      });
      expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          errorCode: "GUIDE_TEXT_INDETERMINATE",
          captureId: null,
        }),
      );
      expect(transport.options.files.get).not.toHaveBeenCalled();
      expect(transport.captures).toHaveBeenCalledOnce();
      expect(transport.put).toHaveBeenCalledOnce();
    },
  );
});

it("retains redirect behavior for polite requests without a connector HTTP policy", async () => {
  const foreign = "https://foreign.example.test/other";
  const transport = setup(canonicalUrl, (url) =>
    url === directoryUrl
      ? new Response(null, {
          status: 302,
          headers: { location: foreign, "tdm-reservation": "1" },
        })
      : new Response("synthetic response"),
  );
  const result = await politeHttpRequest({
    ...transport.options,
    url: directoryUrl,
    headers: { cookie: "SYNTHETIC=1" },
  });
  expect(result).toMatchObject({ outcome: "ok", finalUrl: foreign });
  expect(
    new Headers(transport.fetchFn.mock.calls.at(-1)?.[1]?.headers).has(
      "cookie",
    ),
  ).toBe(false);
});

describe("FU-01 robots cache policy", () => {
  const robotsRules = "User-agent: *\nAllow: /\n";
  const publicUrl = `${baseUrl}/index`;
  const externalRobots = "https://foreign.example.test/robots-policy";
  const offPortalRobots = "https://guides.example.test/robots-policy";
  const onPortalRobots = `${baseUrl}/robots-policy`;

  function cacheSetup(robots: () => Response) {
    return setup(
      canonicalUrl,
      (url) =>
        [externalRobots, offPortalRobots, onPortalRobots].includes(url)
          ? new Response(robotsRules)
          : new Response(guidePdf),
      robots,
    );
  }

  function fetchScoped(transport: ReturnType<typeof setup>) {
    return fetchUrjcGuide(transport.src, {
      ...transport.options,
      sessionCookie: "JSESSIONID=SYNTHETIC",
    });
  }

  function fetchGeneric(transport: ReturnType<typeof setup>) {
    return politeHttpRequest({ ...transport.options, url: publicUrl });
  }

  function calls(transport: ReturnType<typeof setup>): string[] {
    return transport.fetchFn.mock.calls.map(([url]) => String(url));
  }

  describe.each([
    {
      name: "a TDM header",
      robots: () =>
        new Response(robotsRules, { headers: { "tdm-reservation": "1" } }),
      reason: "TDM_RESERVED",
      outcome: "reserved",
      genericHops: [robotsUrl, publicUrl],
    },
    {
      name: "a same-origin redirect outside the portal",
      robots: () =>
        new Response(null, {
          status: 302,
          headers: { location: offPortalRobots },
        }),
      reason: "ROBOTS_UNAVAILABLE",
      outcome: "failed",
      genericHops: [robotsUrl, offPortalRobots, publicUrl],
    },
    {
      name: "a cross-origin redirect",
      robots: () =>
        new Response(null, {
          status: 302,
          headers: { location: externalRobots },
        }),
      reason: "ROBOTS_UNAVAILABLE",
      outcome: "failed",
      genericHops: [robotsUrl, externalRobots, publicUrl],
    },
  ])("$name", ({ robots, outcome, reason, genericHops }) => {
    it.each(["cold", "warmed by a generic request"])(
      "enforces the FU-01 policy with a cache that is %s",
      async (cacheState) => {
        const transport = cacheSetup(robots);
        if (cacheState !== "cold") {
          expect(await fetchGeneric(transport)).toMatchObject({
            outcome: "ok",
          });
          expect(calls(transport)).toEqual(genericHops);
          transport.fetchFn.mockClear();
        }

        expect(await fetchScoped(transport)).toMatchObject({
          outcome,
          fileKey: null,
        });
        expect(transport.attempts).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ errorCode: reason }),
        );
        expect(transport.put).not.toHaveBeenCalled();
        expect(calls(transport)).toEqual(
          cacheState === "cold" || outcome === "failed" ? [robotsUrl] : [],
        );

        if (cacheState !== "cold") {
          // A scoped refusal must not evict the usable generic entry.
          transport.fetchFn.mockClear();
          expect(await fetchGeneric(transport)).toMatchObject({
            outcome: "ok",
          });
          expect(calls(transport)).toEqual([publicUrl]);
        }
      },
    );

    it("keeps the generic result when FU-01 requests robots first", async () => {
      const transport = cacheSetup(robots);
      expect(await fetchScoped(transport)).toMatchObject({ outcome });
      expect(calls(transport)).toEqual([robotsUrl]);

      transport.fetchFn.mockClear();
      expect(await fetchGeneric(transport)).toMatchObject({ outcome: "ok" });
      expect(calls(transport)).toEqual(genericHops);
      expect(transport.put).not.toHaveBeenCalled();
    });
  });

  it.each(["generic first", "FU-01 first"])(
    "reuses a verified in-scope route with compatible policies, %s",
    async (first) => {
      const transport = cacheSetup(
        () =>
          new Response(null, {
            status: 302,
            headers: { location: onPortalRobots },
          }),
      );
      if (first === "generic first") {
        expect(await fetchGeneric(transport)).toMatchObject({ outcome: "ok" });
      } else {
        expect(await fetchScoped(transport)).toMatchObject({
          outcome: "downloaded",
        });
      }

      transport.fetchFn.mockClear();
      expect(await fetchScoped(transport)).toMatchObject({
        outcome: "downloaded",
      });
      expect(await fetchGeneric(transport)).toMatchObject({ outcome: "ok" });
      expect(calls(transport)).toEqual([endpointUrl, publicUrl]);
    },
  );

  it("rechecks an existing origin entry with no request provenance", async () => {
    const transport = cacheSetup(
      () => new Response(robotsRules, { headers: { "tdm-reservation": "1" } }),
    );
    transport.options.robotsCache.set(new URL(baseUrl).origin, {
      status: "missing",
      rawRules: null,
      parsed: null,
      checkedAt: new Date(transport.options.now()),
    });

    expect(await fetchScoped(transport)).toMatchObject({ outcome: "reserved" });
    expect(calls(transport)).toEqual([robotsUrl]);
    expect(transport.put).not.toHaveBeenCalled();
  });

  it("honors the current redirect limit when robots was cached through a hop", async () => {
    const transport = cacheSetup(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: onPortalRobots },
        }),
    );
    expect(await fetchGeneric(transport)).toMatchObject({ outcome: "ok" });

    transport.fetchFn.mockClear();
    expect(
      await politeHttpRequest({
        ...transport.options,
        maxRedirects: 0,
        url: publicUrl,
      }),
    ).toMatchObject({ outcome: "failed", errorCode: "ROBOTS_UNAVAILABLE" });
    expect(calls(transport)).toEqual([robotsUrl]);
  });

  it.each(["host blocklist", "DNS resolution"])(
    "honors the current %s on a cached robots redirect",
    async (guard) => {
      const transport = cacheSetup(
        () =>
          new Response(null, {
            status: 302,
            headers: { location: externalRobots },
          }),
      );
      expect(await fetchGeneric(transport)).toMatchObject({ outcome: "ok" });

      transport.fetchFn.mockClear();
      expect(
        await politeHttpRequest({
          ...transport.options,
          ...(guard === "host blocklist"
            ? { blockedHosts: ["foreign.example.test"] }
            : {
                lookupAddresses: async (host) => [
                  host === "foreign.example.test"
                    ? "127.0.0.1"
                    : "93.184.216.34",
                ],
              }),
          url: publicUrl,
        }),
      ).toMatchObject({ outcome: "failed", errorCode: "ROBOTS_UNAVAILABLE" });
      expect(calls(transport)).toEqual([robotsUrl]);
    },
  );
});

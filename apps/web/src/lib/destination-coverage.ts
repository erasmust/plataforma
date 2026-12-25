import {
  DestinationCoverageMismatch,
  listDestinationCoverage,
  parseDestinationCoverageInput,
} from "@ea/catalog";
import { requireAccess } from "./access.ts";

const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
type OpenDocument = () => Promise<AsyncIterable<Uint8Array> | null>;

async function readDocument(open: OpenDocument) {
  const stream = await open();
  if (stream === null) return { status: "missing" } as const;

  const bytes = new Uint8Array(MAX_DOCUMENT_BYTES);
  let length = 0;
  for await (const chunk of stream) {
    if (chunk.byteLength > MAX_DOCUMENT_BYTES - length)
      return { status: "invalid" } as const;
    bytes.set(chunk, length);
    length += chunk.byteLength;
  }

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const data: unknown = JSON.parse(decoder.decode(bytes.subarray(0, length)));
    return { status: "read", data } as const;
  } catch {
    return { status: "invalid" } as const;
  }
}

/** Server-owned readers open independent private documents only after authorization. */
export async function loadDestinationCoverage(readers: {
  openInventories: OpenDocument;
  openRegistry: OpenDocument;
}) {
  await requireAccess("team.sources.read", "/equipo/cobertura");
  const asOf = new Date().toISOString().slice(0, 10);

  try {
    const inventories = await readDocument(readers.openInventories);
    if (inventories.status !== "read") return inventories;
    const registry = await readDocument(readers.openRegistry);
    if (registry.status !== "read") return registry;

    let input: ReturnType<typeof parseDestinationCoverageInput>;
    try {
      input = parseDestinationCoverageInput(
        inventories.data,
        registry.data,
        asOf,
      );
    } catch {
      return { status: "invalid" } as const;
    }
    try {
      const coverage = await listDestinationCoverage(
        input.scopes,
        input.context,
      );
      return { status: "ready", coverage } as const;
    } catch (error) {
      if (error instanceof DestinationCoverageMismatch)
        return { status: "invalid" } as const;
      throw error;
    }
  } catch {
    // Reader and query errors may contain private paths, URLs or evidence.
    return { status: "unavailable" } as const;
  }
}

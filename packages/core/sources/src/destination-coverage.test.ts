import { describe, expect, it } from "vitest";
import {
  BERGEN_CONNECTOR_ID,
  LODZ_CONNECTOR_ID,
} from "./connectors/destinations/index.ts";
import { requireSourceConnector } from "./connectors/registry.ts";
import { validateDestinationGuideUrls } from "./destination-coverage.ts";

const connector = requireSourceConnector(LODZ_CONNECTOR_ID);
const origin = new URL(connector.defaultBaseUrl).origin;
const canonical = new URL(
  "/en/document/synthetic.html?edition=synthetic",
  origin,
);

describe("validateDestinationGuideUrls", () => {
  it("allows canonical HTTPS guide URLs and validates empty inventories", () => {
    expect(() =>
      validateDestinationGuideUrls(connector.id, [canonical.href]),
    ).not.toThrow();
    expect(() =>
      validateDestinationGuideUrls(BERGEN_CONNECTOR_ID, []),
    ).not.toThrow();
    expect(() => validateDestinationGuideUrls("uam-sigma-html", [])).toThrow();
    expect(() =>
      validateDestinationGuideUrls("synthetic-unknown", []),
    ).toThrow();
  });

  it.each([
    "not-a-url",
    canonical.href.replace("https:", "http:"),
    canonical.href.replace("https://", "https://synthetic:secret@"),
    canonical.href.replace("https:", "HTTPS:"),
    `${canonical.href}#synthetic`,
    `${canonical.href}#`,
    "https://example.invalid/en/document/synthetic.html",
  ])("rejects a URL outside the connector's canonical scope (%#)", (url) => {
    expect(() => validateDestinationGuideUrls(connector.id, [url])).toThrow(
      "destination_url_invalid",
    );
  });

  it("rejects duplicate guide URLs", () => {
    expect(() =>
      validateDestinationGuideUrls(connector.id, [
        canonical.href,
        canonical.href,
      ]),
    ).toThrow("destination_duplicate_url");
  });
});

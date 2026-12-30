import { isHostBlocked } from "@ea/sources";
import { describe, expect, it } from "vitest";
import { type ArrivalData, arrivalData } from "./arrival-data";

/**
 * Sites that may be linked but not quoted. It is the list of the destination
 * facts (M6-41): once that is merged, import FORBIDDEN_HOSTS instead.
 */
const WITHHELD = [
  "erappmus.com",
  "erasmusguru.com",
  "numbeo.com",
  "finn.no",
  "sede.urjc.es",
  // Their terms forbid copying what they publish, and a quote is a copy.
  "bratniak.org",
  "housingtarget.com",
  "spotahome.com",
  "saisaccommodation.it",
  "sciencespo.fr",
  "wu.ac.at",
  "exteriores.gob.es",
  "goc.gov.tr",
  "kaunas.lt",
  "auswaertiges-amt.de",
  // They allow non-commercial use only.
  "hm.edu",
  "incibe.es",
  "international.univie.ac.at",
  "studyinnl.org",
  "studyinsweden.se",
  // Their terms leave out our use: private or non-commercial only, or on request.
  "bkk.hu",
  "crous-bordeaux.fr",
  "crous-lorraine.fr",
  "ersucagliari.it",
  "kit.edu",
  "mos.cudzoziemcy.gov.pl",
  "reseau-stan.com",
  "sw-ka.de",
  "ulb.be",
  "unica.it",
  "univ-lorraine.fr",
  "univaq.it",
  "wroclaw.pl",
  // On hold: nobody has approved them yet.
  "commissioner.brussels",
  "haga.mfa.gov.hu",
  "infotbm.com",
  "ua.pt",
  // It reserves its text against mining.
  "uio.no",
];

/** The sources of the page exist only to be quoted. */
const withheld = (data: Pick<ArrivalData, "sources">) =>
  Object.values(data.sources)
    .map((source) => source.url)
    .filter((url) => isHostBlocked(url, WITHHELD));

describe("M6-35 · the sites that do not let us copy them", () => {
  it("are recognised with any subdomain", () => {
    const [source] = Object.values(arrivalData.sources);
    if (!source) throw new Error("no sources");
    expect(
      withheld({
        sources: { x: { ...source, url: "https://www.incibe.es/x" } },
      }),
    ).toHaveLength(1);
  });
  it("are not quoted", () => {
    expect(withheld(arrivalData)).toEqual([]);
  });
});

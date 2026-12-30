// Written by `pnpm facts:import`. Do not edit by hand.
// biome-ignore-all assist/source/organizeImports: written by a command
// biome-ignore-all format: written by a command
import type { FactBase } from "../model.ts";
import datasets from "./datasets.json" with { type: "json" };
import places from "./places.json" with { type: "json" };
import f0 from "./city-bergen.json" with { type: "json" };
import f1 from "./city-bolonia.json" with { type: "json" };
import f2 from "./city-brno.json" with { type: "json" };
import f3 from "./city-cracovia.json" with { type: "json" };
import f4 from "./city-eindhoven.json" with { type: "json" };
import f5 from "./city-gante.json" with { type: "json" };
import f6 from "./city-lisboa.json" with { type: "json" };
import f7 from "./city-milan.json" with { type: "json" };
import f8 from "./city-munich.json" with { type: "json" };
import f9 from "./city-paris.json" with { type: "json" };
import f10 from "./city-roma.json" with { type: "json" };
import f11 from "./city-viena.json" with { type: "json" };
import f12 from "./country-AT.json" with { type: "json" };
import f13 from "./country-CZ.json" with { type: "json" };
import f14 from "./country-DE.json" with { type: "json" };
import f15 from "./country-FR.json" with { type: "json" };
import f16 from "./country-IT.json" with { type: "json" };
import f17 from "./country-NL.json" with { type: "json" };
import f18 from "./country-NO.json" with { type: "json" };
import f19 from "./country-PL.json" with { type: "json" };
import f20 from "./eu.json" with { type: "json" };
import f21 from "./origin-ES.json" with { type: "json" };
import f22 from "./origin-uam.es.json" with { type: "json" };
import f23 from "./origin-urjc.es.json" with { type: "json" };
import f24 from "./region-emilia-romana.json" with { type: "json" };
import f25 from "./region-isla-de-francia.json" with { type: "json" };
import f26 from "./university-agh.edu.pl.json" with { type: "json" };
import f27 from "./university-iscte-iul.pt.json" with { type: "json" };
import f28 from "./university-iulm.it.json" with { type: "json" };
import f29 from "./university-lmu.de.json" with { type: "json" };
import f30 from "./university-muni.cz.json" with { type: "json" };
import f31 from "./university-ugent.be.json" with { type: "json" };
import f32 from "./university-uib.no.json" with { type: "json" };
import f33 from "./university-unibo.it.json" with { type: "json" };
import f34 from "./university-unibocconi.it.json" with { type: "json" };
import f35 from "./university-unl.pt.json" with { type: "json" };
import f36 from "./university-vut.cz.json" with { type: "json" };

/** Checked against its schema by `facts.test.ts`, not on every read. */
export const FACT_BASE = {
  places,
  datasets,
  files: [f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11, f12, f13, f14, f15, f16, f17, f18, f19, f20, f21, f22, f23, f24, f25, f26, f27, f28, f29, f30, f31, f32, f33, f34, f35, f36],
  adapted: [],
} as unknown as FactBase;

import type { ProposalBlock } from "@ea/mobility";
import { getTranslations } from "next-intl/server";
import { RegisterCommands } from "../../shell/command-palette";
import type { Command } from "../../shell/commands";
import type { ProposalFrame } from "./frame";

/**
 * What «Mis propuestas» adds to the command palette (M6-11, block 4): the
 * proposal of each destination, a new one, the checks and versions of this
 * one, and each of its blocks. Every command is a place the page already has.
 */
export async function ProposalCommands({
  frame,
  draftId,
  blocks,
}: {
  frame: ProposalFrame;
  draftId: string;
  blocks: readonly Pick<
    ProposalBlock,
    "id" | "originItems" | "destinationItems"
  >[];
}) {
  const t = await getTranslations("StudentCommands");
  const here = `/estudiante/propuestas/${draftId}`;
  const commands: Command[] = [
    {
      id: "proposal:checks",
      group: "acciones",
      label: t("proposalChecks"),
      href: `${here}#comprobaciones`,
    },
    {
      id: "proposal:versions",
      group: "acciones",
      label: t("proposalVersions"),
      href: `${here}#versiones`,
    },
    {
      id: "proposal:new",
      group: "acciones",
      label: t("proposalNew"),
      href: "/estudiante/propuestas?nueva=1",
    },
    ...frame.tabs
      .filter((tab) => !tab.current)
      .map(
        (tab): Command => ({
          id: `proposal:${tab.draftId}`,
          group: "destinos",
          label: t("proposalFor", { destination: tab.destination }),
          hint: t("proposalVersionsHint", { count: tab.versionCount }),
          href: tab.href,
        }),
      ),
    ...blocks.map(
      (b, i): Command => ({
        id: `proposal-block:${b.id}`,
        group: "bloques",
        label: t("blockLabel", {
          index: i + 1,
          origin: b.originItems.map((x) => x.title).join(" + "),
          destination: b.destinationItems.map((x) => x.title).join(" + "),
        }),
        hint: t("proposalBlockHint", { destination: frame.destination }),
        href: `${here}#block-${b.id}-title`,
        keywords: [
          ...b.originItems.map((x) => x.code),
          ...b.destinationItems.map((x) => x.code),
        ],
      }),
    ),
  ];
  return <RegisterCommands commands={commands} />;
}

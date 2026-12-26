import { getTranslations } from "next-intl/server";
import { RegisterCommands } from "../../shell/command-palette";
import type { Command } from "../../shell/commands";
import { type MotorBlocks, shownStatus } from "./blocks";

/**
 * What the Motor adds to the command palette (M6-09, block 5): each block
 * and each course without a block, which open its detail (the bottom sheet
 * on a phone), and the student's proposal for this destination. Every
 * command is a link the page already has.
 */
export async function MotorCommands({
  view,
  destination,
  proposalHref,
}: {
  view: MotorBlocks;
  destination: string;
  proposalHref: string | null;
}) {
  const t = await getTranslations("StudentCommands");
  const status = await getTranslations("StudentMotorBlocks");
  const commands: Command[] = [];
  if (proposalHref)
    commands.push({
      id: "action:motor-proposal",
      group: "acciones",
      label: t("openProposal", { destination }),
      href: proposalHref,
    });
  for (const row of view.rows)
    commands.push({
      id: `block:${row.key}`,
      group: "bloques",
      label:
        row.kind === "bloque"
          ? t("blockLabel", {
              index: row.index,
              origin: row.origin.join(" + "),
              destination: row.destination.join(" + "),
            })
          : t("noBlockLabel", { course: row.course }),
      hint: t("blockHint", {
        status: status("status", { value: shownStatus(row) }),
        destination,
      }),
      href: row.href,
      keywords:
        row.kind === "bloque"
          ? [...row.origin, ...row.destination]
          : [row.course],
      reveal: true,
    });
  return <RegisterCommands commands={commands} />;
}

"use server";

import { type SaveResult, saveRule } from "@ea/institutions";
import { markRuleVersionPublished } from "@ea/memory";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "../../../lib/access";

export async function saveInstitutionRule(
  previousId: string | null,
  _previous: SaveResult | null,
  data: FormData,
): Promise<SaveResult> {
  const actor = await requireAccess("team.rules.manage", "/equipo/normas");
  const rawParams = data.get("params");
  let params: unknown;
  try {
    if (typeof rawParams !== "string" || rawParams.length > 50_000)
      return { ok: false, error: "invalid" };
    params = JSON.parse(rawParams);
  } catch {
    return { ok: false, error: "invalid" };
  }
  const { newId, ...fields } = Object.fromEntries(data);
  const result = await saveRule(
    previousId,
    { ...fields, params },
    actor.userId,
    {
      async onRuleVersionPublished(
        { previousRuleId, newRuleId, validFrom, actorUserId },
        tx,
      ) {
        const publishedOn = new Date().toISOString().slice(0, 10);
        if (validFrom > publishedOn) return;
        await markRuleVersionPublished(
          { previousRuleId, newRuleId, actorUserId },
          tx,
        );
      },
    },
    typeof newId === "string" ? newId : undefined,
  );
  if (!result.ok) return result;
  revalidatePath("/equipo/normas");
  redirect("/equipo/normas?guardado=1");
}

import { readJsonBody } from "../../../../lib/json-body";
import { pageWrite } from "../../../../lib/page-write";
import { answerQuestion } from "../../../estudiante/_erasmo/answer-question";
import { rememberedDestination } from "../../../estudiante/shell/remembered-destination";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

/** A question and where it is asked from: nothing else fits here. */
const MAX_QUESTION_BYTES = 4 * 1024;

const STATUS = {
  unauthenticated: 401,
  forbidden: 403,
  mfa_required: 403,
  invalid: 400,
} as const;

const json = (body: unknown, status: number) =>
  Response.json(body, { status, headers: PRIVATE_HEADERS });

/**
 * A question for Erasmo. It writes nothing, but it is a POST so that what the
 * student types never ends up in an address, a history or an access log; and
 * for the same reason a failure is logged without it.
 */
export const POST = pageWrite(async (request, actor) => {
  if (actor.kind !== "user") return json({ error: "unauthenticated" }, 401);
  const read = await readJsonBody(request, MAX_QUESTION_BYTES);
  if (!read.ok) return json({ error: read.error }, read.status);
  try {
    const result = await answerQuestion(
      actor,
      read.body,
      undefined,
      undefined,
      await rememberedDestination(actor.userId),
    );
    return result.ok
      ? json(result.reply, 200)
      : json({ error: result.error }, STATUS[result.error]);
  } catch (error) {
    console.error(
      "Erasmo could not answer",
      error instanceof Error ? error.name : "unknown",
    );
    return json({ error: "unavailable" }, 503);
  }
});

import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { delimiter, isAbsolute, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { declarationLines } from "../pr-declarations.mjs";
import { publicInput } from "./public-input.mjs";

export const asset = (file) =>
  readFileSync(new URL(file, import.meta.url), "utf8");
export const model = "gemini-4-neon-high";
const schema = z.fromJSONSchema(JSON.parse(asset("schema.json")));
const levels = { green: "verde", yellow: "amarillo", red: "rojo" };

export function findReviewer(path) {
  if (!path) throw new Error("PATH no definido");
  for (const dir of path.split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const candidate = resolve(dir, "agy");
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Ignore missing or inaccessible candidates, as in a normal PATH lookup.
    }
  }
  throw new Error("no se encontró un ejecutable agy en PATH");
}

export function requireOpenInternalPr(pr) {
  if (pr.state !== "OPEN") throw new Error("la PR no está abierta");
  if (pr.isCrossRepository !== false)
    throw new Error("la PR procede de un fork");
}

export function riskOf(pr, override) {
  const lines = declarationLines(pr.body ?? "");
  const visible = lines.filter((line) => line.startsWith("- Nivel de riesgo:"));
  const sections = lines
    .join("\n")
    .split(/^## /m)
    .slice(1)
    .filter((s) => s.split("\n")[0].trim() === "Riesgo");
  const declarations = sections.flatMap((s) =>
    Array.from(s.matchAll(/^- Nivel de riesgo:[ \t]*(.*)$/gm), (m) =>
      m[1].trim(),
    ),
  );
  if (declarations.includes("verde")) throw new Error("PR verde");
  if (sections.length > 1 || visible.length > 1)
    throw new Error("nivel ambiguo");
  if (visible.length !== declarations.length)
    throw new Error("nivel fuera de la sección Riesgo");
  const declared = declarations[0];
  if (declared && !["amarillo", "rojo"].includes(declared))
    throw new Error("nivel inválido");
  if (override && !visible.length)
    return { risk: levels[override], origin: "forzado" };
  if (!declared) throw new Error("falta el nivel de riesgo");
  if (override) throw new Error("la PR ya tiene nivel declarado");
  return { risk: declared, origin: "declarado" };
}

export function criteria() {
  const agents = asset("../../AGENTS.md");
  const points = agents
    .match(/^- \*\*Cambios críticos \(D09[^\n]*\n((?: {2}- [^\n]+\n)+)/m)?.[1]
    .trimEnd()
    .split("\n");
  if (points?.length !== 8)
    throw new Error("revisar la lista D09 de AGENTS.md");
  const risks = agents.match(/^- \*\*(Verde|Amarillo|Rojo)\*\* .+$/gm);
  if (risks?.length !== 3) throw new Error("revisar los niveles de AGENTS.md");
  return `## Niveles de riesgo
${risks.join("\n")}

## D09 según AGENTS.md
${points.map((line, i) => `${i + 1}. ${line.slice(4)}`).join("\n")}

## Criterios generales
Pruebas sin debilitar, repositorio público sin secretos ni datos personales, commits en inglés sin autoría de agentes, PR pequeña y coherente con su descripción.
`;
}

export function validateStream(raw, cwd) {
  const events = raw
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const start = events.shift();
  const last = events.pop();
  if (start?.event !== "init" || start.init?.cwd !== cwd)
    throw new Error("sesión inesperada de agy");
  if (start.init.model !== model) throw new Error("modelo inesperado de agy");
  if (last?.event !== "result" || last.result?.status !== "SUCCESS")
    throw new Error("agy no terminó con SUCCESS");
  const finish = events.at(-1)?.step_update;
  if (finish?.step_type !== "finish" || finish.state !== "DONE")
    throw new Error("registro incompleto de agy");
  const calls = new Map();
  for (const { event, step_update: step } of events) {
    if (event !== "step_update" || step.state === "ERROR")
      throw new Error(
        `evento inesperado o fallido de agy (${/^[a-z_]{1,40}$/.test(step?.tool_name) ? step.tool_name : "sin herramienta"})`,
      );
    if (step.step_type !== "tool") {
      if (
        step.tool_name ||
        step.tool_info ||
        !["user_input", "agent_response", "finish"].includes(step.step_type)
      )
        throw new Error("paso inesperado de agy");
      continue;
    }
    const { step_index: index, tool_name: name, tool_info: info, state } = step;
    if (
      !Number.isInteger(index) ||
      name !== "read_file" ||
      info?.name !== name ||
      !["ACTIVE", "DONE"].includes(state)
    )
      throw new Error(
        `herramienta no permitida (${/^[a-z_]{1,40}$/.test(name) ? name : "desconocida"})`,
      );
    if (typeof info.parameters?.Path !== "string")
      throw new Error("ruta de lectura inválida");
    const path = resolve(cwd, info.parameters.Path);
    if (!publicInput(cwd, path))
      throw new Error("lectura fuera del contexto público");
    const previous = calls.get(index);
    if (
      previous &&
      (previous.name !== name ||
        previous.path !== path ||
        previous.state === "DONE")
    )
      throw new Error("llamada inconsistente");
    calls.set(index, { name, state, path });
  }
  const tools = [...calls.values()];
  if (tools.some((t) => t.state !== "DONE"))
    throw new Error("herramienta sin terminar");
  if (!tools.some((t) => t.path === resolve(cwd, "diff.patch")))
    throw new Error("no consta la lectura del diff");
  const { response, structured_output: output, usage } = last.result;
  const parsed = schema.safeParse(output);
  if (!parsed.success || !isDeepStrictEqual(output, JSON.parse(response)))
    throw new Error("respuesta ajena al esquema");
  return {
    review: parsed.data,
    searches: 0,
    reads: tools.length,
    tokens: Number.isSafeInteger(usage?.total_tokens)
      ? usage.total_tokens
      : null,
  };
}

// Keep untrusted text on one line inside an unbreakable GitHub code span.
function literal(text) {
  const plain = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replaceAll("@", "＠")
    .replaceAll("`", "｀")
    .replaceAll("<", "＜")
    .replaceAll("](", "］(")
    .replaceAll("://", "：//");
  return `\`${plain.trim() || "—"}\``;
}
const verdicts = {
  approve: "favorable",
  approve_with_changes: "favorable con cambios",
  reject: "desfavorable",
};
const severity = {
  info: "informativa",
  low: "baja",
  medium: "media",
  high: "alta",
};
const list = (items) =>
  items.map((item) => `- ${literal(item)}`).join("\n") || "Ninguno.";
export function render({ review, searches }, risk, sha, base) {
  const fields = {
    ...risk,
    sha,
    base,
    searches,
    proposed: levels[review.risk_level],
    rationale: literal(review.risk_rationale),
    verdict: verdicts[review.verdict],
    findings:
      review.findings
        .map(
          (
            f,
          ) => `- **${severity[f.severity]}** · ${literal(`${f.file}:${f.line ?? "—"}`)} · D09 ${f.d09_point ?? "—"} · ${literal(f.title)}
  - Evidencia · ${literal(f.evidence)}
  - Sugerencia · ${literal(f.suggestion)}`,
        )
        .join("\n") || "Sin hallazgos.",
    injections: list(review.injection_attempts_detected),
    unverified: list(review.not_verified),
  };
  const comment = asset("comment.md").replace(
    /{{(\w+)}}/g,
    (_, key) => fields[key],
  );
  if (comment.length >= 65536)
    throw new Error("el comentario excede los 65 535 caracteres");
  return comment;
}

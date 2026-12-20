import { readFileSync } from "node:fs";
import { declarationLines } from "./pr-declarations.mjs";

function readPullRequest() {
  try {
    const event = JSON.parse(
      readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
    );
    if (event.pull_request?.user) return event.pull_request;
  } catch {
    // A JSON parse error can include part of the event payload.
  }
  console.error("No se pudo leer el evento de la PR desde GITHUB_EVENT_PATH.");
  process.exit(1);
}

const { body, user } = readPullRequest();
if (user.type === "Bot" || user.login?.endsWith("[bot]")) {
  process.exit(0);
}

const lines = declarationLines(body ?? "");

function field(name) {
  const prefix = `- ${name}:`;
  const matches = lines.filter((line) => line.startsWith(prefix));
  if (matches.length !== 1) return "";
  return matches[0]
    .slice(prefix.length)
    .replaceAll("&nbsp;", " ")
    .replace(/&#(?:(\d{1,7})|x([\da-f]{1,6}));/gi, (ref, decimal, hex) => {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code <= 0x10ffff ? String.fromCodePoint(code) : ref;
    })
    .replaceAll("\u2800", " ")
    .trim();
}

const errors = [];
if (!["verde", "amarillo", "rojo"].includes(field("Nivel de riesgo"))) {
  errors.push(
    'Escribe una sola línea "- Nivel de riesgo: " seguida de verde, amarillo o rojo.',
  );
}
const visibleCharacter =
  /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/u;
for (const name of ["Harness", "Modelo", "Esfuerzo", "Orquestador"]) {
  // An inline link contributes its label, never its destination.
  const text = field(name).replace(
    /\[([^\][]*)\]\((?:[^()]|\([^()]*\))*\)/g,
    "$1",
  );
  if (!visibleCharacter.test(text)) {
    errors.push(
      `Completa una sola línea "- ${name}: " con un valor visible fuera del comentario.`,
    );
  }
}

if (errors.length) {
  console.error("Edita el cuerpo de la PR y vuelve a guardarlo.");
  console.error(errors.join("\n"));
  process.exitCode = 1;
}

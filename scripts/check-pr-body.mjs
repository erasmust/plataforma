import { readFileSync } from "node:fs";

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

const lines = (body ?? "")
  .replace(/<!--.*?(?:-->|$)/gs, "")
  .split("\n")
  .map((line) => line.trim());

function field(name) {
  const prefix = `- ${name}:`;
  const matches = lines.filter((line) => line.startsWith(prefix));
  return matches.length === 1 ? matches[0].slice(prefix.length).trim() : "";
}

const errors = [];
if (!["verde", "amarillo", "rojo"].includes(field("Nivel de riesgo"))) {
  errors.push(
    'Escribe una sola línea "- Nivel de riesgo: " seguida de verde, amarillo o rojo.',
  );
}
for (const name of ["Harness", "Modelo", "Esfuerzo", "Orquestador"]) {
  if (!field(name)) {
    errors.push(
      `Completa una sola línea "- ${name}: " con un valor fuera del comentario.`,
    );
  }
}

if (errors.length) {
  console.error("Edita el cuerpo de la PR y vuelve a guardarlo.");
  console.error(errors.join("\n"));
  process.exitCode = 1;
}

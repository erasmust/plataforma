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

function declarationLines(markdown) {
  const lines = [];
  let fence = "";
  let inComment = false;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      // Only a bare fence of the same kind, at least as long, can close it.
      if (marker?.[1].startsWith(fence) && /^[ \t]*$/.test(marker[2]))
        fence = "";
      continue;
    }
    if (
      !inComment &&
      marker &&
      !(marker[1][0] === "`" && marker[2].includes("`"))
    ) {
      fence = marker[1];
      continue;
    }

    const text = inComment ? `<!--${line}` : line;
    const visible = text.replace(/<!--.*?(-->|$)/gs, (_, end) => {
      inComment = !end;
      return "";
    });
    lines.push(visible.trim());
  }
  return lines;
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
  if (!visibleCharacter.test(field(name))) {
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

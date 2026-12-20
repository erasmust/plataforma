export function declarationLines(markdown) {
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

    // Pair equal-length backtick runs once, even on lines with unmatched runs.
    const ticks = [...line.matchAll(/`+/g)];
    const next = new Map();
    const ends = new Map();
    for (const tick of ticks.reverse()) {
      const length = tick[0].length;
      if (next.has(length)) ends.set(tick.index, next.get(length));
      next.set(length, tick.index + length);
    }

    let visible = "";
    let start = 0;
    for (const token of line.matchAll(/<!--|-->|`+/g)) {
      if (token.index < start) continue;
      if (inComment) {
        if (token[0] === "-->") {
          inComment = false;
          start = token.index + 3;
        }
      } else if (token[0] === "<!--") {
        visible += line.slice(start, token.index);
        inComment = true;
      } else if (ends.has(token.index)) {
        const end = ends.get(token.index);
        visible += line.slice(start, end);
        start = end;
      }
    }
    if (!inComment) visible += line.slice(start);
    lines.push(visible.trim());
  }
  return lines;
}

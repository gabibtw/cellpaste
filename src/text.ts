/** Splits tab separated clipboard text into rows, following the quoting rules of spreadsheets. */
export function parseText(text: string): string[][] {
  const rows: string[][] = [[]];
  let at = 0;
  for (;;) {
    const quoted = text[at] === '"' ? readQuoted(text, at) : undefined;
    let cell: string;
    if (quoted) {
      cell = quoted.cell;
      at = quoted.end;
    } else {
      const start = at;
      while (at < text.length && !'\t\r\n'.includes(text[at]!)) at++;
      cell = text.slice(start, at);
    }
    rows[rows.length - 1]!.push(cell);

    if (at >= text.length) break;
    if (text[at] === '\t') {
      at++;
      continue;
    }
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1;
    if (at >= text.length) break; // the line end that closes the last row
    rows.push([]);
  }
  return rows;
}

/** A cell counts as quoted only if its closing quote is followed by a separator; `"A" grade` is plain text. */
function readQuoted(text: string, start: number): { cell: string; end: number } | undefined {
  let at = start + 1;
  for (;;) {
    at = text.indexOf('"', at);
    if (at < 0) return undefined;
    if (text[at + 1] !== '"') break;
    at += 2;
  }
  const end = at + 1;
  if (end < text.length && !'\t\r\n'.includes(text[end]!)) return undefined;
  return { cell: text.slice(start + 1, at).replaceAll('""', '"').replace(/\r\n?/g, '\n'), end };
}

export function formatText(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) => row.map((cell) => (/^"|[\t\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join('\t'))
    .join('\r\n');
}

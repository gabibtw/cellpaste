/** Splits text into rows, following the quoting rules of spreadsheets. Text from the clipboard is separated by tabs. */
export function parseText(text: string, separator = '\t'): string[][] {
  const rows: string[][] = [[]];
  const ends = `${separator}\r\n`;
  const code = separator.charCodeAt(0);
  let at = 0;
  for (;;) {
    // Some programs write `"a", "b"`. On the clipboard a space is part of the cell.
    let start = at;
    if (separator !== '\t') while (text[start] === ' ') start++;
    const quoted = text[start] === '"' ? readQuoted(text, start, ends) : undefined;
    let cell: string;
    if (quoted) {
      cell = quoted.cell;
      at = quoted.end;
    } else {
      start = at;
      for (; at < text.length; at++) {
        const next = text.charCodeAt(at);
        if (next === code || next === 10 || next === 13) break;
      }
      cell = text.slice(start, at);
    }
    rows[rows.length - 1]!.push(cell);

    if (at >= text.length) break;
    if (text[at] === separator) {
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
function readQuoted(text: string, start: number, ends: string): { cell: string; end: number } | undefined {
  let at = start + 1;
  for (;;) {
    at = text.indexOf('"', at);
    if (at < 0) return undefined;
    if (text[at + 1] !== '"') break;
    at += 2;
  }
  const end = at + 1;
  if (end < text.length && !ends.includes(text[end]!)) return undefined;
  return { cell: text.slice(start + 1, at).replaceAll('""', '"').replace(/\r\n?/g, '\n'), end };
}

export function formatText(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) => row.map((cell) => (/^"|[\t\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join('\t'))
    .join('\r\n');
}

export type Decimal = '.' | ',';

interface ShownNumber {
  value: number;
  /** Size of the last digit shown: 0.01 for "1,234.50". */
  step: number;
}

const NUMBER: Record<Decimal, RegExp> = {
  // 1234  1,234  1'234  1 234  12,34,567 (India)
  '.': /^(\d+|\d{1,3}([,'’ ])\d{3}(?:\2\d{3})*|\d{1,2}(?:,\d{2})+,\d{3}|)(?:\.(\d+))?(?:e([+-]?\d{1,3}))?$/i,
  ',': /^(\d+|\d{1,3}([.'’ ])\d{3}(?:\2\d{3})*|)(?:,(\d+))?(?:e([+-]?\d{1,3}))?$/i,
};

export function readShownNumber(text: string, decimal: Decimal): ShownNumber | undefined {
  // A currency sign may stand before or after the number, never inside it.
  let rest = text.replace(/(?<!\d\s*)\p{Sc}|\p{Sc}(?!\s*\d)/u, '').replace(/\s+/g, ' ').trim();
  let sign = 1;
  if (/^\(.*\)$/.test(rest)) {
    sign = -1;
    rest = rest.slice(1, -1).trim();
  }
  const minus = /^[-−+] ?/.exec(rest);
  if (minus) {
    if (minus[0][0] !== '+') sign = -sign;
    rest = rest.slice(minus[0].length);
  }
  let exponent = 0;
  if (/^%|%$/.test(rest)) {
    exponent = -2;
    rest = rest.replace(/^% ?| ?%$/, '');
  }
  const match = NUMBER[decimal].exec(rest);
  if (!match) return undefined;
  const whole = match[1]!.replace(/\D/g, '');
  const fraction = match[3] ?? '';
  // "007" is a code, not a number, and a double cannot hold more than 15 digits safely.
  if (!(whole + fraction) || /^0\d/.test(whole) || (whole + fraction).replace(/^0+/, '').length > 15) return undefined;
  exponent += Number(match[4] ?? 0);
  const value = sign * Number(`${whole || 0}.${fraction || 0}e${exponent}`);
  return { value: value || 0, step: 10 ** (exponent - fraction.length) };
}

/**
 * Reads a number the way people write it: "1.234,50 ₺", "(500)", "%12", "1 234,5".
 * Returns undefined for anything else, including codes such as "007".
 */
export function parseNumber(text: string, decimal: Decimal): number | undefined {
  return readShownNumber(text, decimal)?.value;
}

/** True when `raw` is the number behind the displayed text, so rounding is fine but a date is not. */
export function isShownAs(raw: number, text: string): boolean {
  const bare = text.replace(/[^\d.,'’\s()+−%-]/g, '');
  return (['.', ','] as const).some((decimal) =>
    [text, bare].some((candidate) => {
      const shown = readShownNumber(candidate, decimal);
      return shown !== undefined && Math.abs(shown.value - raw) <= shown.step * 0.5000001 + Math.abs(raw) * 1e-12;
    }),
  );
}

/**
 * Looks for the decimal separator in a column of numbers. One "12,5" or "1.234,56" settles it, "1.234" alone does not.
 * Returns undefined if no cell proves it, or if the cells contradict each other. Then ask the person.
 */
export function findDecimal(cells: Iterable<string>): Decimal | undefined {
  let found: Decimal | undefined;
  for (const cell of cells) {
    const point = parseNumber(cell, '.');
    const comma = parseNumber(cell, ',');
    // Both can read "12" and "1.234", neither can read "Price" and "15.01.2027".
    if ((point === undefined) === (comma === undefined)) continue;
    const proof = point === undefined ? ',' : '.';
    if (found && found !== proof) return undefined;
    found = proof;
  }
  return found;
}

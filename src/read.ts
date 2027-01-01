import { type Decimal, isShownAs, parseNumber } from './number.ts';
import { parseText } from './text.ts';

export type Value = string | number | boolean;

/** A merged area. Its text is in the top left cell; the other cells are empty unless `fillMerged` is set. */
export interface Merge {
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
}

export interface Sheet {
  /** Every cell as it was displayed. All rows have the same length. */
  rows: string[][];
  /** Same shape as `rows`, with real numbers and booleans where the source marks them as such. */
  values: Value[][];
  merges: Merge[];
  source: 'excel' | 'google-sheets' | 'libreoffice' | 'html' | 'text';
  /** The decimal separator used in `rows`, if it is known. */
  decimal?: Decimal;
}

export interface ReadOptions {
  /** Decimal separator to assume when the source does not say. Without it such numbers stay text. */
  decimal?: Decimal;
  /** Repeat the content of a merged area in all of its cells. */
  fillMerged?: boolean;
}

export type ClipboardSource = ClipboardEvent | DataTransfer | { html?: string; text?: string };

/** Reads the cells of a paste event, a DataTransfer, or HTML and text you already have. */
export function readCells(source: ClipboardSource, options: ReadOptions = {}): Sheet {
  const { html, text } = contents(source);
  return (html && readHtml(html, text, options)) || readText(text, options);
}

/** Reads a table that is on the page. */
export function readTable(table: HTMLTableElement, options: ReadOptions = {}): Sheet {
  return readRows(table, 'html', new Map(), options.decimal, options);
}

function contents(source: ClipboardSource): { html: string; text: string } {
  const data = 'clipboardData' in source ? source.clipboardData : source;
  if (!data) return { html: '', text: '' };
  if ('getData' in data) return { html: data.getData('text/html'), text: data.getData('text/plain') };
  return { html: data.html ?? '', text: data.text ?? '' };
}

function readText(text: string, { decimal }: ReadOptions): Sheet {
  const rows = pad(parseText(text), '');
  const values = rows.map((row) => row.map((cell) => toNumber(cell, decimal) ?? cell));
  return { rows, values, merges: [], source: 'text', ...(decimal && { decimal }) };
}

function readHtml(html: string, text: string, options: ReadOptions): Sheet | undefined {
  // The parsed document is inert: no script runs and nothing is downloaded.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const css = [...doc.querySelectorAll('style')].map((style) => style.textContent).join('\n');
  const source = detectSource(doc);
  for (const element of doc.querySelectorAll('style, script, title')) element.remove();

  const tables = [...doc.querySelectorAll('table')].filter((table) => !table.parentElement?.closest('table'));
  const [table] = tables;
  if (!table) {
    // Google Sheets puts a single cell in a span.
    const cell = source === 'google-sheets' && doc.querySelector('[data-sheets-value], [data-sheets-root]');
    if (!cell) return undefined;
    const shown = cellText(cell);
    const { text: exact, value } = markedValue(cell, shown) ?? { text: shown, value: shown };
    return { rows: [[exact]], values: [[value]], merges: [], source };
  }
  // A table in the middle of an article or mail: the plain text holds all of it, the table does not.
  const mixed = tables.length > 1 || (source === 'html' && squeeze(doc.body.textContent) !== squeeze(table.textContent));
  if (mixed && text) return undefined;

  const separator = /mso-displayed-decimal-separator:\s*"\\?([.,])"/.exec(css)?.[1] as Decimal | undefined;
  return readRows(table, source, source === 'excel' ? excelStyles(css) : new Map(), separator ?? options.decimal, options);
}

function detectSource(doc: Document): Sheet['source'] {
  const generator = doc.querySelector('meta[name="generator" i]')?.getAttribute('content') ?? '';
  if (generator === 'cellpaste') return 'html'; // it carries the Google Sheets marker, too
  if (doc.querySelector('google-sheets-html-origin, [data-sheets-root]')) {
    // Excel keeps these attributes on cells that came from Google Sheets, but not the marker element.
    if (!doc.querySelector('meta[name="ProgId" i][content^="Excel" i]')) return 'google-sheets';
  }
  if (/excel/i.test(generator)) return 'excel';
  if (/libreoffice|openoffice/i.test(generator)) return 'libreoffice';
  return 'html';
}

interface CellStyle {
  format: string;
  aligned: boolean;
}

function readRows(
  table: HTMLTableElement,
  source: Sheet['source'],
  styles: Map<string, CellStyle>,
  decimal: Decimal | undefined,
  options: ReadOptions,
): Sheet {
  const trs = [...table.rows].filter((tr) => !isSpacer(tr));
  const rows: string[][] = trs.map(() => []);
  const values: Value[][] = trs.map(() => []);
  const merges: Merge[] = [];

  trs.forEach((tr, row) => {
    let column = 0;
    for (const td of tr.cells) {
      while (rows[row]![column] !== undefined) column++; // taken by a cell that spans down from above
      const shown = cellText(td);
      const { text, value } = readValue(td, shown, source, styles, decimal);
      const columnSpan = Math.max(td.colSpan, 1);
      const rowSpan = Math.min(td.rowSpan || trs.length, trs.length - row);
      // Excel also uses colspan for text that runs over into empty neighbours. That is not a merge.
      const merged = columnSpan * rowSpan > 1 && !/mso-ignore:\s*colspan/.test(td.getAttribute('style') ?? '');
      if (merged) merges.push({ row, column, rowSpan, columnSpan });
      for (let y = 0; y < rowSpan; y++) {
        for (let x = 0; x < columnSpan; x++) {
          const filled = (x === 0 && y === 0) || (merged && options.fillMerged);
          rows[row + y]![column + x] = filled ? text : '';
          values[row + y]![column + x] = filled ? value : '';
        }
      }
      column += columnSpan;
    }
  });
  return { rows: pad(rows, ''), values: pad<Value>(values, ''), merges, source, ...(decimal && { decimal }) };
}

/** Excel ends some tables with a hidden, empty row that only carries the column widths. */
function isSpacer(tr: HTMLTableRowElement): boolean {
  return tr.getAttribute('height') === '0' && /display:\s*none/.test(tr.getAttribute('style') ?? '') && !tr.textContent.trim();
}

function readValue(
  td: HTMLTableCellElement,
  shown: string,
  source: Sheet['source'],
  styles: Map<string, CellStyle>,
  decimal: Decimal | undefined,
): { text: string; value: Value } {
  const marked = source === 'excel' ? undefined : markedValue(td, shown);
  if (marked) return marked;

  const align = td.getAttribute('align');
  let content = shown;
  if (source === 'excel') {
    // Only booleans and errors are centred by themselves.
    if (align === 'center') return { text: shown, value: TRUE.has(shown) || (FALSE.has(shown) ? false : shown) };
    // A narrow column shows 123456789012 as 1.23E+11. The digits are gone, so this must not pass for the number.
    if (/\dE[+-]\d/.test(shown)) return { text: shown, value: shown };
    const style = styles.get(td.className);
    const format = style?.format ?? 'General';
    // Accounting formats put a space on both sides of text, too.
    if (/_.@|@_./.test(format)) shown = shown.trim();
    // A number without a format of its own is always aligned right, unless the user aligned the cell.
    const isText = format === '@' || (format === 'General' && align !== 'right' && !style?.aligned);
    if (isText || isDateFormat(format)) return { text: shown, value: shown };
    for (const unit of unitsIn(format)) content = content.replace(unit, '');
    // Accounting formats display zero as a dash.
    if (content.trim() === '-' && format.includes('"-"')) content = '0';
  }
  const number = toNumber(content, decimal);
  // Number formats may pad with spaces to line digits up. They are not part of the content.
  return number === undefined ? { text: shown, value: shown } : { text: shown.replace(/\s{2,}/g, '').trim(), value: number };
}

/** What Excel displays for booleans in its various languages. */
const TRUE = new Set('TRUE DOĞRU WAHR VRAI VERDADERO VERO VERDADEIRO WAAR PRAWDA ИСТИНА SANT SAND SANN TOSI PRAVDA IGAZ'.split(' '));
const FALSE = new Set('FALSE YANLIŞ FALSCH FAUX FALSO ONWAAR FAŁSZ ЛОЖЬ FALSKT FALSK USANN EPÄTOSI NEPRAVDA HAMIS'.split(' '));

/** The fixed words in a number format: "kg" in `0 "kg"`, "kr" in `#,##0 [$kr-41D]`. */
function unitsIn(format: string): string[] {
  return [...format.matchAll(/"([^"]*[^"\s-][^"]*)"|\[\$([^\]-]+)[^\]]*\]/g)].map((match) => (match[1] ?? match[2])!);
}

/** Reads the raw value that LibreOffice and Google Sheets store next to the displayed text. */
function markedValue(cell: Element, shown: string): { text: string; value: Value } | undefined {
  let raw: unknown;
  const sdval = cell.getAttribute('sdval');
  if (sdval) {
    // LibreOffice also writes data-sheets-value, but drops the decimals there.
    raw = Number(sdval.replace(',', '.'));
    if (/;BOOLEAN$/i.test(cell.getAttribute('sdnum') ?? '')) raw = raw !== 0;
  } else {
    try {
      const data = JSON.parse(cell.getAttribute('data-sheets-value') ?? 'null');
      raw = data?.['1'] === 4 ? Boolean(data['4']) : data?.[String(data['1'])];
    } catch {
      return undefined;
    }
  }
  if (typeof raw === 'boolean') return { text: shown, value: raw };
  // The attribute can be older than the text, so it only counts if both say the same.
  if (typeof raw === 'number') return isShownAs(raw, shown) ? { text: shown.trim(), value: raw } : { text: shown, value: shown };
  if (typeof raw === 'string' && squeeze(raw) === squeeze(shown)) {
    const exact = raw.replace(/\r\n?/g, '\n');
    return { text: exact, value: exact };
  }
  return undefined;
}

function excelStyles(css: string): Map<string, CellStyle> {
  const styles = new Map<string, CellStyle>();
  for (const [, name, body] of css.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
    const format = /mso-number-format:\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/.exec(body!);
    styles.set(name!, {
      // "\@" and "\0022" are CSS escapes.
      format: (format?.[1] ?? format?.[2] ?? 'General')
        .trim()
        .replace(/\\([0-9a-f]{4}|[^])/gi, (_, c: string) => (c.length === 4 ? String.fromCharCode(parseInt(c, 16)) : c)),
      aligned: /text-align:\s*(left|center|right)/.test(body!),
    });
  }
  return styles;
}

function isDateFormat(format: string): boolean {
  if (/^(General|Fixed|Standard|Percent|Scientific|Currency)$/i.test(format)) return false;
  const codes = format.replace(/"[^"]*"|\\.|[_*].|\[[^\]]*\]|General/gi, '');
  return /[dmyhs]/i.test(codes);
}

const SKIP = new Set(['RT', 'RP', 'STYLE', 'SCRIPT', 'TEMPLATE']);
const BLOCK = /^(ADDRESS|BLOCKQUOTE|DD|DIV|DL|DT|H[1-6]|LI|OL|P|PRE|SECTION|TABLE|TR|UL)$/;
const BREAK = '\u0001';

/** The text of a cell as a browser would show it: source line breaks are spaces, <br> and blocks are line breaks. */
function cellText(cell: Element): string {
  let out = '';
  const walk = (node: Node, keepSpaces: boolean): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = child.nodeValue!.replaceAll(BREAK, '');
        out += keepSpaces ? text.replace(/\r\n?/g, '\n').replace(/[ \t]/g, '\u00a0') : text.replace(/[ \t\r\n\f]+/g, ' ');
      } else if (child.nodeType === 1) {
        const element = child as Element;
        if (SKIP.has(element.tagName)) continue;
        if (element.tagName === 'BR') {
          out += '\n';
          continue;
        }
        const block = BLOCK.test(element.tagName);
        if (block) out += BREAK;
        walk(element, keepSpaces || keepsSpaces(element));
        if (block) out += BREAK;
      }
    }
  };
  walk(cell, keepsSpaces(cell));
  return out
    .replace(/^[ \u0001]+|[ \u0001]+$/g, '')
    .replace(/ *\n? *\u0001[ \u0001]*/g, '\n')
    .replace(/ *\n */g, '\n')
    .replace(/ {2,}/g, ' ')
    .replace(/\n$/, '')
    .replaceAll('\u00a0', ' ');
}

function keepsSpaces(element: Element): boolean {
  return element.tagName === 'PRE' || /white-space:\s*(pre|break-spaces)/.test(element.getAttribute('style') ?? '');
}

function toNumber(text: string, decimal: Decimal | undefined): number | undefined {
  return decimal && parseNumber(text, decimal);
}

function squeeze(text: string): string {
  return text.replace(/\s+/g, '');
}

function pad<T>(rows: T[][], empty: T): T[][] {
  const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0);
  return rows.map((row) => Array.from({ length: width }, (_, column) => row[column] ?? empty));
}

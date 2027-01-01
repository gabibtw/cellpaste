import { EncodingError, readCsv } from './csv.ts';
import { type Format, formatFor, type Locale, localeOf, plainNumber } from './format.ts';
import { type Decimal, parseNumber } from './number.ts';
import type { Merge, Sheet, Value } from './read.ts';
import { scanXml } from './xml.ts';
import { openZip, type ReadPart, TooLargeError } from './zip.ts';

export type { Merge, Sheet, Value };

/** What `<input type="file">`, drag and drop or `fetch` give you. */
export type FileSource = Blob | ArrayBuffer | Uint8Array<ArrayBuffer>;

export interface FileOptions {
  /** Name of the sheet, or its position counted from 0. Default: the first visible one. A CSV file has only one. */
  sheet?: string | number;
  /**
   * Excel displays numbers and dates the way the computer is set up, and the file does not say how that was.
   * For CSV files that are not UTF-8 it decides which letters they can contain.
   * Default: the language of the browser. Example: `de-DE`.
   */
  locale?: string;
  /** Also read hidden and filtered rows and columns. */
  includeHidden?: boolean;
  /** Repeat the content of a merged area in all of its cells. */
  fillMerged?: boolean;
  /** Refuse sheets with more cells, empty ones included. Default: 5 million. */
  maxCells?: number;
  /** CSV: the character between two cells. Found out from the file if you leave it out. */
  separator?: string;
  /** CSV: the encoding, such as `windows-1254`. Found out from the file and `locale` if you leave it out. */
  encoding?: string;
  /** CSV: the decimal separator. Without it `values` has the numbers as text, because the file does not say how to read them. */
  decimal?: Decimal;
}

export interface FileSheet extends Sheet {
  source: 'xlsx' | 'csv';
  /** For CSV the name of the file, like in Excel. */
  name: string;
  /** The names of all visible sheets in the file. */
  sheets: string[];
  /** What the rows and columns are called in the file: 12 and "F". Use them to point people to a cell. */
  rowNumbers: number[];
  columnNames: string[];
  /** How many rows and columns were left out because they are hidden. */
  hidden: { rows: number; columns: number };
  /** Cells with a number format that is not supported. They hold the plain number. */
  unformatted: { row: number; column: number; format: string }[];
  /** CSV: what was used to read the file. If people see wrong letters or columns, let them choose and read it again. */
  separator?: string;
  encoding?: string;
}

/**
 * - `not-xlsx`: neither an .xlsx nor a CSV file
 * - `xls`: the format of Excel 2003 and older
 * - `password`: the file is protected with a password
 * - `no-sheet`: there is no sheet with this name or position
 * - `too-large`: more cells than `maxCells`, or too much data to unpack
 * - `damaged`: an .xlsx file that cannot be read
 * - `encoding`: a CSV file with letters that cannot be read. Saving it as "CSV UTF-8" helps.
 */
export type FileErrorCode = 'not-xlsx' | 'xls' | 'password' | 'no-sheet' | 'too-large' | 'damaged' | 'encoding';

export class FileError extends Error {
  code: FileErrorCode;
  constructor(code: FileErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'FileError';
    this.code = code;
  }
}

/** Reads a CSV file or one sheet of an .xlsx file. The result looks like that of `readCells`. */
export async function readFile(file: FileSource, options: FileOptions = {}): Promise<FileSheet> {
  const bytes = await bytesOf(file);
  const locale = localeOf(options.locale);
  const decoder = options.encoding === undefined ? undefined : new TextDecoder(options.encoding);
  if (options.separator !== undefined && !/^[^"\r\n]$/.test(options.separator)) throw new RangeError('The separator has to be one character.');
  try {
    return (await readBook(bytes, locale, options)) ?? readText(bytes, 'name' in file ? String(file.name) : '', locale, decoder, options);
  } catch (error) {
    if (error instanceof FileError) throw error;
    if (error instanceof EncodingError) throw new FileError('encoding', error.message, { cause: error });
    if (error instanceof TooLargeError) throw new FileError('too-large', 'The file is too large.', { cause: error });
    throw new FileError('damaged', 'The file is damaged.', { cause: error });
  }
}

async function bytesOf(file: FileSource): Promise<Uint8Array<ArrayBuffer>> {
  if (ArrayBuffer.isView(file)) return new Uint8Array(file.buffer, file.byteOffset, file.byteLength);
  return new Uint8Array('arrayBuffer' in file ? await file.arrayBuffer() : file);
}

function readText(bytes: Uint8Array<ArrayBuffer>, file: string, locale: Locale, decoder: TextDecoder | undefined, options: FileOptions): FileSheet {
  const { decimal, maxCells = MAX_CELLS } = options;
  const csv = bytes.length > 0 && readCsv(bytes, locale, { separator: options.separator, decoder });
  if (!csv) throw new FileError('not-xlsx', 'This is neither an .xlsx nor a CSV file.');
  // Excel writes empty cells around the others if they have a colour or a border.
  let height = 0;
  let width = 0;
  csv.rows.forEach((row, y) =>
    row.forEach((cell, x) => {
      if (!cell) return;
      height = y + 1;
      width = Math.max(width, x + 1);
    }),
  );
  if (height * width > maxCells) throw tooManyCells(maxCells);
  const rows = csv.rows.slice(0, height).map((row) => Array.from({ length: width }, (_, column) => row[column] ?? ''));
  const name = file.replace(/\.[^.]*$/, '');
  return {
    rows,
    values: rows.map((row) => row.map((cell) => (decimal && parseNumber(cell, decimal)) ?? cell)),
    merges: [],
    source: 'csv',
    ...(decimal && { decimal }),
    name,
    sheets: [name],
    rowNumbers: rows.map((_, row) => row + 1),
    columnNames: Array.from({ length: width }, (_, column) => columnName(column)),
    hidden: { rows: 0, columns: 0 },
    unformatted: [],
    ...(csv.separator && { separator: csv.separator }),
    encoding: csv.encoding,
  };
}

const MAX_CELLS = 5_000_000;
const tooManyCells = (limit: number): FileError => new FileError('too-large', `The sheet has more than ${limit} cells.`);

/** Returns undefined if the file is no zip file, so it cannot be an .xlsx file. */
async function readBook(bytes: Uint8Array<ArrayBuffer>, locale: Locale, options: FileOptions): Promise<FileSheet | undefined> {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    // Excel puts protected .xlsx files into the same container that .xls files use.
    const isProtected = new TextDecoder('latin1').decode(bytes).includes([...'EncryptedPackage'].join('\0'));
    if (isProtected) throw new FileError('password', 'The file is protected with a password.');
    throw new FileError('xls', 'This is an old .xls file. Save it as .xlsx first.');
  }
  const read = openZip(bytes);
  if (!read) return undefined;
  const main = [...(await relationsOf(read, '')).values()].find(({ type }) => type === 'officeDocument')?.path;
  const workbook = main?.endsWith('.xml') && (await read(main));
  if (!workbook || !/<(\w+:)?workbook[\s>]/.test(workbook)) throw new FileError('not-xlsx', 'This is not an .xlsx file.');

  const relations = await relationsOf(read, main!);
  const sheets: { name: string; path: string; visible: boolean }[] = [];
  let startsIn1904 = false;
  scanXml(workbook, {
    open(name, { name: title, id, state, date1904 }) {
      // Newer versions of Excel add a second workbookPr that says nothing about dates.
      if (name === 'workbookPr' && date1904) startsIn1904 = isOn(date1904);
      const target = name === 'sheet' ? relations.get(id ?? '') : undefined;
      // Charts can have a sheet of their own. It has no cells.
      if (target?.type === 'worksheet') sheets.push({ name: title ?? '', path: target.path, visible: !state || state === 'visible' });
    },
  });
  const visible = sheets.filter((sheet) => sheet.visible);
  const wanted = options.sheet ?? 0;
  const sheet = typeof wanted === 'number' ? visible[wanted] : sheets.find(({ name }) => name === wanted);
  if (!sheet) throw new FileError('no-sheet', `There is no sheet ${JSON.stringify(wanted)}.`);

  const part = (type: string) => read([...relations.values()].find((relation) => relation.type === type)?.path ?? '');
  const [xml, strings, styles] = await Promise.all([read(sheet.path), part('sharedStrings'), part('styles')]);
  if (xml === undefined) throw new Error(`${sheet.path} is missing`);
  const content = readSheet(xml, readStrings(strings ?? ''), readStyles(styles ?? '', locale, startsIn1904), locale, startsIn1904, options);
  return { ...content, source: 'xlsx', decimal: locale.decimal, name: sheet.name, sheets: visible.map(({ name }) => name) };
}

/** The files a part refers to, by id. */
async function relationsOf(read: ReadPart, part: string): Promise<Map<string, { type: string; path: string }>> {
  const folder = part.slice(0, part.lastIndexOf('/') + 1);
  const relations = new Map<string, { type: string; path: string }>();
  scanXml((await read(`${folder}_rels/${part.slice(folder.length)}.rels`)) ?? '', {
    open(name, { Id = '', Type = '', Target = '', TargetMode }) {
      if (name !== 'Relationship' || TargetMode === 'External') return;
      const path = decodeURI(new URL(Target, `zip:///${folder}`).pathname);
      relations.set(Id, { type: Type.slice(Type.lastIndexOf('/') + 1), path: path.slice(1) });
    },
  });
  return relations;
}

function readStrings(xml: string): string[] {
  const strings: string[] = [];
  const text = textCollector();
  scanXml(xml, {
    open: text.open,
    text: text.add,
    close(name) {
      text.close(name);
      if (name === 'si') strings.push(text.take());
    },
  });
  return strings;
}

/** Joins the differently styled pieces of a text. Leaves out the reading aids (rPh) of Japanese text. */
function textCollector() {
  let content = '';
  let inText = false;
  let inReading = false;
  return {
    open(name: string): void {
      if (name === 'rPh') inReading = true;
      if (name === 't') inText = !inReading;
    },
    add(text: string): void {
      if (inText) content += text;
    },
    close(name: string): void {
      if (name === 'rPh') inReading = false;
      if (name === 't') inText = false;
    },
    take(): string {
      const text = cleanText(content);
      content = '';
      return text;
    },
  };
}

function cleanText(text: string): string {
  // Characters that XML cannot hold are written as _x000D_.
  const decoded = text.includes('_x') ? text.replace(/_x([\da-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))) : text;
  return decoded.replace(/\r\n?/g, '\n').replaceAll('\u00a0', ' ');
}

/** The number format of every cell style. */
function readStyles(xml: string, locale: Locale, startsIn1904: boolean): Format[] {
  const codes = new Map<string, string>();
  const base: string[] = [];
  const cells: string[] = [];
  let section = '';
  scanXml(xml, {
    open(name, { numFmtId, formatCode, xfId }) {
      if (name === 'cellStyleXfs' || name === 'cellXfs') section = name;
      if (name === 'numFmt' && numFmtId && formatCode !== undefined) codes.set(numFmtId, formatCode);
      if (name !== 'xf') return;
      if (section === 'cellStyleXfs') base.push(numFmtId ?? '0');
      if (section === 'cellXfs') cells.push(numFmtId ?? base[Number(xfId ?? 0)] ?? '0');
    },
    close(name) {
      if (name === section) section = '';
    },
  });
  const formats = new Map<string, Format>();
  return cells.map((id) => {
    const format = formats.get(id) ?? formatFor(codes.get(id) ?? Number(id), locale, startsIn1904);
    formats.set(id, format);
    return format;
  });
}

function missingStyle(style: number): Format {
  return { code: `style ${style}`, number: () => undefined, text: (value) => value };
}

interface Cell {
  row: number;
  column: number;
  text: string;
  value: Value;
  /** The number format, if it is not supported. */
  unknown?: string;
}

function readSheet(
  xml: string,
  strings: string[],
  formats: Format[],
  locale: Locale,
  startsIn1904: boolean,
  { includeHidden, fillMerged, maxCells = MAX_CELLS }: FileOptions,
): Omit<FileSheet, 'source' | 'name' | 'sheets'> {
  const general = formatFor(0, locale, false);
  const cells: Cell[] = [];
  const areas: { top: number; left: number; bottom: number; right: number }[] = [];
  const hiddenRows = new Set<number>();
  const hiddenRanges: [first: number, last: number][] = [];
  const inline = textCollector();
  let height = 0;
  let width = 0;
  let row = -1;
  let column = -1;
  let type = 'n';
  let style = 0;
  let content = '';
  let inValue = false;

  const finish = (): void => {
    const cell: Cell | undefined = readCell(type, content, type === 'inlineStr' ? inline.take() : '', strings, formats[style] ?? (style === 0 ? general : missingStyle(style)), locale, startsIn1904);
    if (!cell) return;
    cell.row = row;
    cell.column = column;
    cells.push(cell);
    height = Math.max(height, row + 1);
    width = Math.max(width, column + 1);
    // One cell in the far corner is enough to fill the memory, and it fits into a tiny file.
    if (height * width > maxCells) throw tooManyCells(maxCells);
  };

  scanXml(xml, {
    open(name, attributes) {
      if (name === 'c') {
        column = attributes.r ? columnOf(attributes.r) : column + 1;
        type = attributes.t ?? 'n';
        style = Number(attributes.s ?? 0);
        content = '';
      } else if (name === 'v') {
        inValue = true;
      } else if (name === 'row') {
        row = attributes.r ? Number(attributes.r) - 1 : row + 1;
        column = -1;
        if (isOn(attributes.hidden)) hiddenRows.add(row);
      } else if (name === 'col') {
        if (isOn(attributes.hidden) || Number(attributes.width ?? 1) === 0) hiddenRanges.push([Number(attributes.min) - 1, Number(attributes.max) - 1]);
      } else if (name === 'mergeCell') {
        const [from = '', to = from] = (attributes.ref ?? '').split(':');
        areas.push({ top: rowOf(from), left: columnOf(from), bottom: rowOf(to), right: columnOf(to) });
      } else {
        inline.open(name);
      }
    },
    text(text) {
      if (inValue) content += text;
      else inline.add(text);
    },
    close(name) {
      if (name === 'c') finish();
      else if (name === 'v') inValue = false;
      else inline.close(name);
    },
  });

  // Where each row and column of the file goes, or -1 for the ones that are left out.
  const isHidden = (index: number): boolean => hiddenRanges.some(([first, last]) => index >= first && index <= last);
  const rowPlaces = places(height, (index) => !includeHidden && hiddenRows.has(index));
  const columnPlaces = places(width, (index) => !includeHidden && isHidden(index));

  const rows = Array.from({ length: rowPlaces.count }, () => new Array<string>(columnPlaces.count).fill(''));
  const values = Array.from({ length: rowPlaces.count }, () => new Array<Value>(columnPlaces.count).fill(''));
  const unformatted: FileSheet['unformatted'] = [];
  const put = (y: number, x: number, cell: Cell): void => {
    rows[y]![x] = cell.text;
    values[y]![x] = cell.value;
    if (cell.unknown !== undefined) unformatted.push({ row: y, column: x, format: cell.unknown });
  };
  const corners = new Map(areas.map(({ top, left }) => [`${top} ${left}`, undefined as Cell | undefined]));
  for (const cell of cells) {
    const corner = corners.size > 0 && `${cell.row} ${cell.column}`;
    if (corner && corners.has(corner)) corners.set(corner, cell);
    const y = rowPlaces.at[cell.row]!;
    const x = columnPlaces.at[cell.column]!;
    if (y >= 0 && x >= 0) put(y, x, cell);
  }

  const merges: Merge[] = [];
  for (const { top, left, bottom, right } of areas) {
    const ys = rowPlaces.at.slice(top, bottom + 1).filter((place) => place >= 0);
    const xs = columnPlaces.at.slice(left, right + 1).filter((place) => place >= 0);
    if (ys.length * xs.length === 0) continue;
    if (ys.length * xs.length > 1) merges.push({ row: ys[0]!, column: xs[0]!, rowSpan: ys.length, columnSpan: xs.length });
    const cell = corners.get(`${top} ${left}`);
    if (!cell) continue;
    // If the first row or column is hidden, the content belongs to the first cell that is left.
    for (const y of fillMerged ? ys : ys.slice(0, 1)) for (const x of fillMerged ? xs : xs.slice(0, 1)) if (!rows[y]![x]) put(y, x, cell);
  }

  const rowNumbers = rowPlaces.at.flatMap((place, index) => (place >= 0 ? index + 1 : []));
  const columnNames = columnPlaces.at.flatMap((place, index) => (place >= 0 ? columnName(index) : []));
  const hidden = { rows: height - rowPlaces.count, columns: width - columnPlaces.count };
  return { rows, values, merges, rowNumbers, columnNames, hidden, unformatted };
}

function readCell(type: string, content: string, inline: string, strings: string[], format: Format, locale: Locale, startsIn1904: boolean): Cell | undefined {
  const cell = { row: 0, column: 0 };
  if (type === 'inlineStr') content = inline;
  if (type === 'str') content = cleanText(content);
  if (type === 'str' || type === 'inlineStr' ? content === '' : content.trim() === '') return undefined;
  if (type === 's' || type === 'str' || type === 'inlineStr') {
    const text = type === 's' ? strings[Number(content)] : content;
    if (text === undefined) throw new Error(`There is no text ${content}`);
    if (!text) return undefined;
    const shown = format.text(text);
    // The format ";;;" displays nothing. The text is still there.
    return { ...cell, text: shown, value: shown || text };
  }
  if (type === 'b') {
    const value = isOn(content.trim());
    return { ...cell, text: locale.booleans[value ? 0 : 1], value };
  }
  if (type === 'e') return { ...cell, text: content, value: content };
  // "d" is an ISO date or time. Excel writes it in "Strict Open XML" files.
  const number = type === 'd' ? serialOf(content, startsIn1904) : Number(content);
  if (!Number.isFinite(number)) return { ...cell, text: content, value: content };
  const shown = format.number(number);
  return shown ? { ...cell, ...shown } : { ...cell, text: plainNumber(number, locale), value: number, unknown: format.code };
}

/** Turns "2027-01-15T14:30:00" into the number of days that Excel would have stored. */
function serialOf(date: string, startsIn1904: boolean): number {
  const match = /^(\d{4}-\d\d-\d\d)?T?(?:(\d\d):(\d\d)(?::([\d.]+))?)?Z?$/.exec(date.trim());
  if (!match) return NaN;
  const [, day, hours = 0, minutes = 0, seconds = 0] = match;
  const days = day ? Date.parse(day) / 86_400_000 + (startsIn1904 ? 24_107 : 25_569) : 0;
  return days + (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) / 86_400;
}

function places(length: number, leaveOut: (index: number) => boolean): { at: number[]; count: number } {
  let count = 0;
  const at = Array.from({ length }, (_, index) => (leaveOut(index) ? -1 : count++));
  return { at, count };
}

function isOn(value: string | undefined): boolean {
  return value === '1' || value === 'true';
}

function rowOf(reference: string): number {
  return Number(reference.replace(/\D/g, '')) - 1;
}

function columnName(column: number): string {
  return (column >= 26 ? columnName(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26));
}

/** "A1" is 0, "AA7" is 26. */
function columnOf(reference: string): number {
  let column = 0;
  for (let i = 0; i < reference.length; i++) {
    const letter = reference.charCodeAt(i) & ~32;
    if (letter >= 65 && letter <= 90) column = column * 26 + letter - 64;
  }
  return column - 1;
}

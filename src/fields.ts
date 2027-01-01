import { parseNumber } from './number.ts';
import { type ReadOptions, readCells, type Sheet, type Value } from './read.ts';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export interface SkippedCell {
  /** Position in the pasted cells, counted from 0. */
  row: number;
  column: number;
  text: string;
  /** `no-field`: outside the form. `locked`: disabled or read-only. `invalid`: the field cannot hold this text. */
  reason: 'no-field' | 'locked' | 'invalid';
}

export interface FillResult {
  sheet: Sheet;
  filled: number;
  skipped: SkippedCell[];
}

export interface FillOptions extends ReadOptions {
  /** Selector for the element that holds one row of fields. Default: `tr`. */
  row?: string;
  /** Called while there are more pasted rows than form rows. Add one row to the page, or do nothing to stop. */
  addRow?: () => void;
  /** Called after cells were filled in, with everything that found no place. */
  onFill?: (result: FillResult) => void;
}

/**
 * Lets people paste a block of cells into a grid of form fields. Filling starts at the field that has the
 * focus. A single value pasted into a text field is left to the browser. Returns a function that stops it.
 */
export function pasteIntoFields(root: HTMLElement, options: FillOptions = {}): () => void {
  const onPaste = (event: ClipboardEvent): void => {
    const target = event.target;
    if (event.defaultPrevented || !isField(target)) return;
    const sheet = readCells(event, options);
    if (isPlainPaste(sheet, target)) return;
    const result = fill(root, target, sheet, options);
    if (!result) return;
    event.preventDefault();
    options.onFill?.(result);
  };
  root.addEventListener('paste', onPaste);
  return () => root.removeEventListener('paste', onPaste);
}

function isPlainPaste(sheet: Sheet, target: Field): boolean {
  const single = sheet.rows.length === 1 && sheet.rows[0]!.length === 1;
  if (target.tagName === 'TEXTAREA') {
    // Several lines of plain text are a paragraph, not a column of cells.
    return single || (sheet.source === 'text' && sheet.rows[0]!.length === 1);
  }
  // Other types reject or, worse, misread text: "1.234,50" becomes 1.2345 in a number field.
  return single && target.tagName === 'INPUT' && /^(text|search|url|tel|email|password)$/.test(target.type);
}

function fill(root: HTMLElement, target: Field, sheet: Sheet, options: FillOptions): FillResult | undefined {
  const selector = options.row ?? 'tr';
  const grid = (): Field[][] =>
    [...root.querySelectorAll(selector)].map(fieldsIn).filter((fields) => fields.length > 0);

  let fields = grid();
  const startRow = fields.findIndex((row) => row.includes(target));
  if (startRow < 0) return undefined;
  const startColumn = fields[startRow]!.indexOf(target);

  while (options.addRow && fields.length < startRow + sheet.rows.length) {
    const before = fields.length;
    options.addRow();
    fields = grid();
    if (fields.length <= before) break;
  }

  const result: FillResult = { sheet, filled: 0, skipped: [] };
  sheet.rows.forEach((cells, row) =>
    cells.forEach((text, column) => {
      const field = fields[startRow + row]?.[startColumn + column];
      const reason = !field ? 'no-field' : isLocked(field) ? 'locked' : setField(field, text, sheet.values[row]![column]!, sheet) ? undefined : 'invalid';
      if (!reason) result.filled++;
      else if (text || reason === 'invalid') result.skipped.push({ row, column, text, reason });
    }),
  );
  return result;
}

function isField(target: unknown): target is Field {
  return target instanceof Element && target.matches(FIELDS);
}

const FIELDS =
  'select, textarea, input:not([type=hidden], [type=button], [type=submit], [type=reset], [type=image], [type=file], [type=radio])';

function fieldsIn(row: Element): Field[] {
  return [...row.querySelectorAll<Field>(FIELDS)];
}

function isLocked(field: Field): boolean {
  return field.matches(':disabled') || (field as HTMLInputElement).readOnly === true;
}

/** Sets a field the way a person would, so that frameworks notice. Returns false if the text does not fit. */
function setField(field: Field, text: string, value: Value, sheet: Sheet): boolean {
  if (field instanceof HTMLSelectElement) {
    const wanted = text.trim();
    const options = [...field.options];
    const option =
      options.find((item) => item.value === wanted) ??
      options.find((item) => item.label.trim().toLowerCase() === wanted.toLowerCase());
    return option !== undefined && setValue(field, HTMLSelectElement.prototype, option.value);
  }
  if (field instanceof HTMLTextAreaElement) {
    return fits(field, text) && setValue(field, HTMLTextAreaElement.prototype, text);
  }
  if (field.type === 'checkbox') {
    const wanted = typeof value === 'boolean' ? value : /^(true|1)$/i.test(text) ? true : /^(false|0|)$/i.test(text) ? false : undefined;
    if (wanted !== undefined && wanted !== field.checked) field.click();
    return wanted !== undefined;
  }
  let content = text.replaceAll('\n', ' ');
  if (field.type === 'number' || field.type === 'range') {
    // 1.23E+11 in text has lost digits on the way, see readCells.
    if (typeof value === 'string' && /\dE[+-]?\d/i.test(text)) return false;
    const number = typeof value === 'number' ? value : sheet.decimal && parseNumber(text, sheet.decimal);
    content = typeof number === 'number' ? String(number) : text.trim();
  }
  return fits(field, content) && setValue(field, HTMLInputElement.prototype, content);
}

function fits(field: HTMLInputElement | HTMLTextAreaElement, text: string): boolean {
  return field.maxLength < 0 || text.length <= field.maxLength;
}

function setValue(field: Field, prototype: object, value: string): boolean {
  // React replaces the setter on the element itself. The one on the prototype lets it see the change.
  const set = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!;
  const before = field.value;
  set.call(field, value);
  if (value && !field.value) {
    set.call(field, before); // the browser refused it, for example "15 Jan" in a date field
    return false;
  }
  if (field.value !== before) {
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}

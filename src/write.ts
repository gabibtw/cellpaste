import { formatText } from './text.ts';

export type Input = string | number | bigint | boolean | Date | null | undefined;

export interface ClipboardContents {
  html: string;
  text: string;
}

// Excel reads the styles and x: attributes, Google Sheets the data-sheets- ones (only after the marker
// element) and LibreOffice sdval and sdnum. The separators keep "1234.5" a number in every locale.
const HEAD =
  '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><meta name="generator" content="cellpaste"><style>' +
  'table{mso-displayed-decimal-separator:"\\.";mso-displayed-thousand-separator:"\\,";}' +
  'br{mso-data-placement:same-cell;}' +
  '.cp-text{mso-number-format:"\\@";white-space:pre-wrap;}' +
  '.cp-long{mso-number-format:0;}' +
  '.cp-date{mso-number-format:"yyyy\\-mm\\-dd";}' +
  '.cp-time{mso-number-format:"yyyy\\-mm\\-dd\\ hh\\:mm\\:ss";}' +
  '</style></head><body><google-sheets-html-origin></google-sheets-html-origin><table data-sheets-root="1">';
const TAIL = '</table></body></html>';

/**
 * Turns values into clipboard HTML and text. Strings stay text in the spreadsheet, so "01234" and
 * "=1+1" arrive as they are. Numbers, booleans and dates arrive as real numbers, booleans and dates.
 */
export function toClipboard(rows: readonly (readonly Input[])[]): ClipboardContents {
  const cells = rows.map((row) => row.map(toCell));
  const body = cells.map((row) => `<tr>${row.map((cell) => cell.html).join('')}</tr>`).join('');
  return { html: HEAD + body + TAIL, text: formatText(cells.map((row) => row.map((cell) => cell.text))) };
}

/** Puts cells into a copy, cut or dragstart event. Call it from your own event handler. */
export function writeCells(event: ClipboardEvent | DragEvent, rows: readonly (readonly Input[])[]): void {
  const data = 'clipboardData' in event ? event.clipboardData : event.dataTransfer;
  if (!data) return;
  const { html, text } = toClipboard(rows);
  data.setData('text/html', html);
  data.setData('text/plain', text);
  if ('clipboardData' in event) event.preventDefault(); // a drag must not be cancelled
}

/** Copies cells to the clipboard. Call it directly from a click or key handler; browsers refuse it elsewhere. */
export async function copyCells(rows: readonly (readonly Input[])[]): Promise<void> {
  // A copy event also works on plain http pages, where navigator.clipboard does not exist.
  if (copyWithEvent(rows) || copyWithEvent(rows, true)) return;
  const { html, text } = toClipboard(rows);
  const blob = (type: string, content: string) => ({ [type]: new Blob([content], { type }) });
  await navigator.clipboard.write([new ClipboardItem({ ...blob('text/html', html), ...blob('text/plain', text) })]);
}

function copyWithEvent(rows: readonly (readonly Input[])[], withSelection = false): boolean {
  let done = false;
  const onCopy = (event: ClipboardEvent): void => {
    writeCells(event, rows);
    event.stopImmediatePropagation();
    done = true;
  };
  // Safari only copies when something is selected.
  const restore = withSelection ? selectPlaceholder() : undefined;
  window.addEventListener('copy', onCopy, true);
  try {
    document.execCommand('copy');
  } finally {
    window.removeEventListener('copy', onCopy, true);
    restore?.();
  }
  return done;
}

function selectPlaceholder(): () => void {
  const selection = document.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i)) : [];
  const focused = document.activeElement as (HTMLElement & Partial<HTMLInputElement>) | null;
  const { selectionStart, selectionEnd } = focused ?? {};
  const placeholder = document.createElement('span');
  placeholder.textContent = ' ';
  placeholder.style.cssText = 'position:fixed;top:0;white-space:pre;user-select:text;-webkit-user-select:text';
  // Inside an open dialog the rest of the page cannot be selected.
  (focused?.closest('dialog') ?? document.body).append(placeholder);
  selection?.selectAllChildren(placeholder);
  return () => {
    placeholder.remove();
    selection?.removeAllRanges();
    for (const range of ranges) selection?.addRange(range);
    focused?.focus({ preventScroll: true });
    // Number fields and the like report null and cannot be restored.
    if (typeof selectionStart === 'number') focused?.setSelectionRange?.(selectionStart, selectionEnd ?? selectionStart);
  };
}

interface Cell {
  html: string;
  text: string;
}

function toCell(value: Input): Cell {
  switch (typeof value) {
    case 'string':
      return value ? textCell(value) : EMPTY;
    case 'boolean': {
      const text = value ? 'TRUE' : 'FALSE';
      return cell(text, `x:bool="${text}" sdval="${Number(value)}" sdnum="1033;1033;BOOLEAN"`, { 1: 4, 4: Number(value) });
    }
    case 'bigint':
    case 'number': {
      if (typeof value === 'number' && !Number.isFinite(value)) return EMPTY;
      const text = String(value);
      // Spreadsheets keep 15 digits and replace the rest with zeros.
      if (/^-?\d{16,}$/.test(text)) return textCell(text);
      // From 12 digits on they show 1.23E+11 unless the cell has a number format.
      return numberCell(Number(value), text, /^-?\d{12,}$/.test(text) ? 'cp-long' : '');
    }
    default:
      return value && !Number.isNaN(value.getTime()) ? dateCell(value) : EMPTY;
  }
}

const EMPTY: Cell = { html: '<td></td>', text: '' };

function textCell(text: string): Cell {
  const value = text.replace(/\r\n?/g, '\n');
  return cell(value, 'class="cp-text" sdnum="1033;1033;@"', { 1: 2, 2: value });
}

function numberCell(value: number, text: string, className: string): Cell {
  const attributes = `${className && `class="${className}" `}x:num="${value}" sdval="${value}" sdnum="1033;"`;
  return cell(text, attributes, { 1: 3, 3: value });
}

function dateCell(date: Date): Cell {
  const two = (part: number): string => String(part).padStart(2, '0');
  const day = `${String(date.getFullYear()).padStart(4, '0')}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  const time = `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
  const dateOnly = time === '00:00:00';
  const text = dateOnly ? day : `${day} ${time}`;
  // Spreadsheets count days from 30 December 1899. Excel has no dates before 1900 and counts
  // 29 February 1900, which never was, so earlier dates are sent as text.
  const serial =
    (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()) -
      Date.UTC(1899, 11, 30)) /
    86_400_000;
  if (serial < 61 || date.getFullYear() > 9999) return textCell(text);
  const format = dateOnly ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm:ss';
  const attributes =
    `class="${dateOnly ? 'cp-date' : 'cp-time'}" x:num="${serial}" sdval="${serial}" sdnum="1033;1033;${format.toUpperCase()}" ` +
    `data-sheets-numberformat="${escapeHtml(JSON.stringify({ 1: dateOnly ? 5 : 7, 2: format, 3: 1 }))}"`;
  return cell(text, attributes, { 1: 3, 3: serial });
}

function cell(text: string, attributes: string, sheetsValue: Record<number, string | number>): Cell {
  // LibreOffice reads the attributes in order and lets the last one win, so its own ones come last.
  const html = `<td data-sheets-value="${escapeHtml(JSON.stringify(sheetsValue))}" ${attributes}>${contentHtml(text)}</td>`;
  return { html, text };
}

/** Repeated spaces and spaces at the edges would collapse in HTML. This is how Excel itself writes them. */
function contentHtml(text: string): string {
  return escapeHtml(text)
    .replace(/^ +| +$| +(?=\n)|(?<=\n) +| {2,}/g, (spaces) => `<span style="mso-spacerun:yes">${'&nbsp;'.repeat(spaces.length)}</span>`)
    .replaceAll('\n', '<br>');
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

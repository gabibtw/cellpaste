import assert from 'node:assert/strict';
import { test } from 'node:test';
import './dom.js';
import { readCells, toClipboard, writeCells } from '../dist/index.js';

const rows = [
  ['01234', 1234.5, -7, true, null],
  ['two\nlines', '  spaces  here ', '<b>&"x"</b>', '=1+1', undefined],
  ['"quoted"', 123456789012, '123456789012345678', 2n ** 70n, ''],
];

test('what is written can be read back exactly', () => {
  const { html, text } = toClipboard(rows);
  const expected = [
    ['01234', 1234.5, -7, true, ''],
    ['two\nlines', '  spaces  here ', '<b>&"x"</b>', '=1+1', ''],
    ['"quoted"', 123456789012, '123456789012345678', '1180591620717411303424', ''],
  ];
  assert.deepEqual(readCells({ html }).values, expected);
  assert.equal(readCells({ html }).source, 'html');
  assert.deepEqual(readCells({ text }).rows, expected.map((row) => row.map((value) => (value === true ? 'TRUE' : String(value)))));
});

test('without the attributes the visible text is still right', () => {
  const html = toClipboard(rows).html.replace(/ (data-sheets-value|sdval|sdnum)="[^"]*"/g, '');
  assert.deepEqual(readCells({ html }).rows[1].slice(0, 4), ['two\nlines', '  spaces  here ', '<b>&"x"</b>', '=1+1']);
});

test('strings are marked as text for every spreadsheet', () => {
  const { html } = toClipboard([['01234']]);
  assert.match(html, /\.cp-text\{mso-number-format:"\\@"/);
  assert.match(html, /<td data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;01234&quot;}" class="cp-text" sdnum="1033;1033;@">01234<\/td>/);
  assert.match(html, /<google-sheets-html-origin>/);
});

test('numbers do not depend on the locale', () => {
  const { html } = toClipboard([[1234.5]]);
  assert.match(html, /x:num="1234.5" sdval="1234.5" sdnum="1033;">1234.5</);
  assert.match(html, /mso-displayed-decimal-separator:"\\\."/);
});

test('long numbers keep their digits', () => {
  const { html } = toClipboard([[12345678901, 123456789012, 1234567890123456]]);
  const cells = html.match(/<td.*?<\/td>/g);
  assert.doesNotMatch(cells[0], /cp-/);
  assert.match(cells[1], /class="cp-long"/);
  assert.match(cells[2], /class="cp-text"/);
});

test('dates', () => {
  const cell = (date) => toClipboard([[date]]);
  assert.match(cell(new Date(2027, 0, 15)).html, /class="cp-date" x:num="46402" .*>2027-01-15</);
  assert.match(cell(new Date(2027, 0, 15, 12)).html, /class="cp-time" x:num="46402.5" .*>2027-01-15 12:00:00</);
  assert.match(cell(new Date(1900, 2, 1)).html, /x:num="61"/);
  assert.match(cell(new Date(1899, 0, 1)).html, /class="cp-text".*>1899-01-01</);
  assert.equal(cell(new Date(2027, 0, 15)).text, '2027-01-15');
  assert.equal(cell(new Date(NaN)).text, '');
  assert.equal(cell(NaN).text, '');
});

test('copy and drag events', () => {
  for (const [type, key] of [['copy', 'clipboardData'], ['dragstart', 'dataTransfer']]) {
    const event = new Event(type, { cancelable: true });
    const data = {};
    event[key] = { setData: (format, value) => (data[format] = value) };
    writeCells(event, [['a', 'b']]);
    assert.equal(data['text/plain'], 'a\tb');
    assert.match(data['text/html'], /<table/);
    assert.equal(event.defaultPrevented, type === 'copy');
  }
});

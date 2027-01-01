import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FileError, readFile } from '../dist/file.js';
import { formatFor, localeOf } from '../dist/format.js';
import { book, text, zip } from './book.js';

const fixture = (name) => readFileSync(new URL(`fixtures/${name}`, import.meta.url));
const real = new Uint8Array(fixture('excel-tr.xlsx'));
const turkish = { locale: 'tr-TR' };
const american = { locale: 'en-US' };
const failsWith = (code) => (error) => error instanceof FileError && error.code === code;

test('a file saved by Excel', async () => {
  const sheet = await readFile(real, turkish);
  assert.deepEqual(sheet.rows, [
    ['Urunler', '', '', 'iki\nsatir', '', ''],
    ['00417', '1.234,50', '00417', '', '', ''],
    ['15.01.2027', '15.01.2027 14:30', '14:30', '12,5%', '-1.234,50 TL', ''],
    ['DOĞRU', '#DIV/0!', '1.235,50', 'a  b', '123456789012', ''],
    ['kalin ve duz', '', '', '', '', '5 kg'],
    ['', '', '', '', '', ''],
    ['Ad', '', '', '', '', ''],
    ['x', '', '', '', '', ''],
    ['x', '', '', '', '', ''],
  ]);
  assert.deepEqual(sheet.values.slice(1, 5), [
    ['00417', 1234.5, '00417', '', '', ''],
    ['2027-01-15', '2027-01-15T14:30', '14:30', 0.125, -1234.5, ''],
    [true, '#DIV/0!', 1235.5, 'a  b', 123456789012, ''],
    ['kalin ve duz', '', '', '', '', 5],
  ]);
  assert.deepEqual(sheet.merges, [
    { row: 0, column: 0, rowSpan: 1, columnSpan: 3 },
    { row: 0, column: 3, rowSpan: 2, columnSpan: 1 },
  ]);
  assert.equal(sheet.source, 'xlsx');
  assert.equal(sheet.decimal, ',');
  assert.equal(sheet.name, 'Siparis & "2027"');
  assert.deepEqual(sheet.sheets, ['Siparis & "2027"', 'Fiyatlar']);
  // Row 5 and column F are hidden, row 10 is filtered out.
  assert.deepEqual(sheet.hidden, { rows: 2, columns: 1 });
  assert.deepEqual(sheet.rowNumbers, [1, 2, 3, 4, 6, 7, 8, 9, 11]);
  assert.deepEqual(sheet.columnNames, ['A', 'B', 'C', 'D', 'E', 'G']);
  assert.deepEqual(sheet.unformatted, []);
});

test('hidden rows and columns on request, merged areas filled', async () => {
  const sheet = await readFile(real, { ...turkish, includeHidden: true, fillMerged: true });
  assert.equal(sheet.rows.length, 11);
  assert.deepEqual(sheet.rows[0], ['Urunler', 'Urunler', 'Urunler', 'iki\nsatir', '', '', '']);
  assert.equal(sheet.rows[1][3], 'iki\nsatir');
  assert.equal(sheet.rows[4][0], 'gizli satir');
  assert.equal(sheet.rows[5][5], 'gizli sutun');
  assert.deepEqual(sheet.hidden, { rows: 0, columns: 0 });
});

test('choosing a sheet', async () => {
  assert.deepEqual((await readFile(real, { ...turkish, sheet: 'Fiyatlar' })).rows, [['', ''], ['', '7,25']]);
  assert.equal((await readFile(real, { sheet: 1 })).name, 'Fiyatlar');
  assert.deepEqual((await readFile(real, { sheet: 'Gizli' })).rows, [['saklanan']]);
  await assert.rejects(readFile(real, { sheet: 'Nope' }), failsWith('no-sheet'));
  await assert.rejects(readFile(real, { sheet: 2 }), failsWith('no-sheet'));
});

test('the same file as Blob, File and ArrayBuffer', async () => {
  const expected = (await readFile(real, turkish)).rows;
  for (const source of [new Blob([real]), new File([real], 'a.xlsx'), real.buffer.slice(real.byteOffset, real.byteOffset + real.length)]) {
    assert.deepEqual((await readFile(source, turkish)).rows, expected);
  }
});

test('1,596 numbers look like they do in a Turkish Excel', () => {
  const locale = localeOf('tr-TR');
  const different = [];
  for (const [code, pairs] of Object.entries(JSON.parse(fixture('excel-tr-formats.json')))) {
    const format = formatFor(code.startsWith('#') && /^#\d+$/.test(code) ? Number(code.slice(1)) : code, locale, false);
    for (const [value, expected] of pairs) {
      const text = format.number(value)?.text;
      if (text !== expected) different.push({ code, value, expected, text });
    }
  }
  assert.deepEqual(different, []);
});

test('numbers and dates follow the language', async () => {
  const file = book(
    '<row r="1"><c r="A1" s="1"><v>1234567.5</v></c><c r="B1" s="2"><v>46392</v></c><c r="C1" s="3"><v>46392</v></c><c r="D1" t="b"><v>0</v></c><c r="E1"><v>0.1</v></c></row>',
    { formats: ['#,##0.00', 'dd/mm/yyyy', 'd mmmm'] },
  );
  const rows = async (locale) => (await readFile(file, { locale })).rows[0];
  assert.deepEqual(await rows('en-US'), ['1,234,567.50', '05/01/2027', '5 January', 'FALSE', '0.1']);
  assert.deepEqual(await rows('de-DE'), ['1.234.567,50', '05.01.2027', '5 Januar', 'FALSCH', '0,1']);
  assert.deepEqual(await rows('fr-FR'), ['1 234 567,50', '05/01/2027', '5 janvier', 'FAUX', '0,1']);
  assert.deepEqual(await rows('ja-JP'), ['1,234,567.50', '05/01/2027', '5 January', 'FALSE', '0.1']);
});

test('values: codes stay text, dates are written one way, numbers are complete', async () => {
  const formats = ['00000', '000-00-0000', 'd.m.yy', 'h:mm AM/PM', '[h]:mm', '0.0', '#,##0.00 "TL"', ';;;', 'mmm yy', 'yyyy-mm-dd hh:mm:ss'];
  const numbers = [417, 123456789, 46402, 0.75, 1.5, 1.23456, -5, 7, 46402, 46402.7512345];
  const cells = numbers.map((number, i) => `<c s="${i + 1}"><v>${number}</v></c>`).join('');
  const { rows, values } = await readFile(book(`<row>${cells}</row>`, { formats }), american);
  assert.deepEqual(rows, [['00417', '123-45-6789', '15.1.27', '6:00 PM', '36:00', '1.2', '-5.00 TL', '', 'Jan 27', '2027-01-15 18:01:47']]);
  assert.deepEqual(values, [['00417', '123-45-6789', '2027-01-15', '18:00', '36:00', 1.23456, -5, 7, '2027-01-15', '2027-01-15T18:01:47']]);
});

test('an unsupported number format is reported, not guessed', async () => {
  const file = book('<row><c s="1"><v>0.5</v></c><c s="2"><v>46402</v></c><c s="3"><v>-1</v></c><c s="4"><v>3</v></c></row>', {
    formats: ['# ?/?', '[$-2000000]dd/mm/yyyy', 'dd/mm/yyyy', '[DBNum1]0'],
  });
  const { rows, values, unformatted } = await readFile(file, american);
  assert.deepEqual(rows, [['0.5', '46402', '-1', '3']]);
  assert.deepEqual(values, [[0.5, 46402, -1, 3]]);
  assert.deepEqual(unformatted.map(({ column, format }) => [column, format]), [[0, '# ?/?'], [1, '[$-2000000]dd/mm/yyyy'], [2, 'dd/mm/yyyy'], [3, '[DBNum1]0']]);
});

test('a hidden text and a language that does not exist', async () => {
  const file = book(`<row>${text('A1', 'secret').replace('<c', '<c s="1"')}<c s="2"><v>46402</v></c><c s="3"><v>46402</v></c></row>`, {
    formats: [';;;', '[$-no_such]d mmm', '[$-no_such]dd.mm.yyyy'],
  });
  const { rows, values, unformatted } = await readFile(file, american);
  assert.deepEqual(rows, [['', '46402', '15.01.2027']]);
  assert.deepEqual(values, [['secret', 46402, '2027-01-15']]);
  assert.equal(unformatted.length, 1);
});

test('a style that is missing from the file', async () => {
  const { rows, unformatted } = await readFile(book('<row><c s="4"><v>46402</v></c></row>'), american);
  assert.deepEqual(rows, [['46402']]);
  assert.deepEqual(unformatted, [{ row: 0, column: 0, format: 'style 4' }]);
});

test('texts: styled pieces, reading aids, escapes, line breaks, entities', async () => {
  const strings = [
    '<si><r><rPr><b/></rPr><t>bold</t></r><r><t xml:space="preserve"> plain</t></r></si>',
    '<si><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh></si>',
    '<si><t>a_x000D_\nb &amp; &#x1F642; &lt;i&gt;</t></si>',
    '<si><t/></si>',
    '<si><t><![CDATA[<raw> & done]]></t></si>',
  ].join('');
  const cells = [0, 1, 2, 3, 4].map((i) => `<c t="s"><v>${i}</v></c>`).join('');
  const { rows } = await readFile(book(`<row>${cells}</row>`, { strings }));
  assert.deepEqual(rows, [['bold plain', '東京', 'a\nb & 🙂 <i>', '', '<raw> & done']]);
});

test('XML as other programs write it', async () => {
  const sheet = `<?xml version='1.0'?><!-- > --><x:worksheet xmlns:x='m'><x:sheetData>
    <x:row><x:c t='str'><x:f>"a>b"</x:f><x:v>no addresses</x:v></x:c><x:c note="a > b" t="n"><x:v> 5 </x:v></x:c></x:row>
    <x:row r='3'><x:c r='C3'><x:v>1e2</x:v></x:c><x:c r="D3"/></x:row></x:sheetData></x:worksheet>`;
  const { rows, values } = await readFile(book('', { parts: { 'xl/worksheets/sheet1.xml': sheet } }), american);
  assert.deepEqual(rows, [['no addresses', '5', ''], ['', '', ''], ['', '', '100']]);
  assert.equal(values[2][2], 100);
});

test('dates since 1904 and ISO dates', async () => {
  const cells = '<row><c s="1"><v>44940</v></c><c s="2" t="d"><v>2027-01-15T14:29:59.9999997904</v></c><c s="3" t="d"><v>14:30:00.00</v></c></row>';
  const formats = ['dd/mm/yyyy', 'dd/mm/yyyy hh:mm', 'hh:mm'];
  // The second workbookPr is from a newer version of Excel.
  const workbook = '<workbookPr date1904="1"/><extLst><ext><x15:workbookPr chartTrackingRefBase="1"/></ext></extLst>';
  assert.deepEqual((await readFile(book(cells, { formats, workbook }), turkish)).rows, [['15.01.2027', '15.01.2027 14:30', '14:30']]);
  assert.deepEqual((await readFile(book(cells, { formats }), turkish)).rows, [['14.01.2023', '15.01.2027 14:30', '14:30']]);
});

test('merged areas with a hidden first row, and far beyond the cells', async () => {
  const rows = `<row r="1" hidden="1">${text('A1', 'title')}</row><row r="2">${text('B2', 'x')}</row><row r="3">${text('C3', 'y')}</row>`;
  const after = '<mergeCells><mergeCell ref="A1:A2"/><mergeCell ref="C3:XFD1048576"/></mergeCells>';
  const sheet = await readFile(book(rows, { after }));
  assert.deepEqual(sheet.rows, [['title', 'x', ''], ['', '', 'y']]);
  assert.deepEqual(sheet.merges, []);
});

test('zip variants: not compressed, zip64', async () => {
  const row = `<row>${text('A1', 'ok')}</row>`;
  assert.deepEqual((await readFile(book(row, { stored: true }))).rows, [['ok']]);
  assert.deepEqual((await readFile(book(row, { zip64: true }))).rows, [['ok']]);
});

test('a tiny file with one far cell does not fill the memory', async () => {
  const far = book(`<row r="1">${text('A1', 'a')}</row><row r="1048576">${text('XFD1048576', 'z')}</row>`);
  assert.ok(far.length < 3000);
  await assert.rejects(readFile(far), failsWith('too-large'));
  await assert.rejects(readFile(real, { maxCells: 10 }), failsWith('too-large'));
});

test('column names', async () => {
  const { columnNames } = await readFile(book(`<row r="1">${text('AAB1', 'x')}</row>`));
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702, 703].map((i) => columnNames[i]), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA', 'AAB']);
});

test('cells without a value are empty', async () => {
  const cells = '<c t="s"/><c t="s"><v></v></c><c t="str"><f>A9</f><v></v></c><c t="inlineStr"/><c><v/></c><c t="b"/><c><v>1</v></c>';
  const { rows } = await readFile(book(`<row>${cells}</row>`, { strings: '<si><t>first</t></si>' }));
  assert.deepEqual(rows, [['', '', '', '', '', '', '1']]);
});

test('an empty sheet', async () => {
  const sheet = await readFile(book(''));
  assert.deepEqual([sheet.rows, sheet.values, sheet.rowNumbers], [[], [], []]);
});

test('other files are refused with a reason', async () => {
  const container = (name) => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, ...Buffer.from(name, 'utf16le')]);
  await assert.rejects(readFile(container('Workbook')), failsWith('xls'));
  await assert.rejects(readFile(container('EncryptedPackage')), failsWith('password'));
  for (const other of ['<html><body>a;b</body></html>', '<table border=1><tr><td>1</td></tr></table>', '<?xml version="1.0"?><Workbook/>', '%PDF-1.7\n1;2', '{\\rtf1 a;b}', 'GIF89a\u0001\0;']) {
    await assert.rejects(readFile(new TextEncoder().encode(other)), failsWith('not-xlsx'), other);
  }
  await assert.rejects(readFile(new Uint8Array()), failsWith('not-xlsx'));
  await assert.rejects(readFile(zip({ 'word/document.xml': '<a/>' })), failsWith('not-xlsx'));
  await assert.rejects(readFile(book('', { parts: { 'xl/workbook.xml': '<html></html>' } })), failsWith('not-xlsx'));
  await assert.rejects(readFile(book('', { parts: { 'xl/worksheets/sheet1.xml': undefined } })), failsWith('damaged'));
  await assert.rejects(readFile(book('<row><c><v>1</v')), failsWith('damaged'));
  await assert.rejects(readFile(book('<row><c t=s><v>0</v></c></row>')), failsWith('damaged'));
  await assert.rejects(readFile(book('<row><c t="s"><v>7</v></c></row>')), failsWith('damaged'));
  await assert.rejects(readFile(book(`<row>${text('A1', '&#x110000;')}</row>`)), failsWith('damaged'));
  await assert.rejects(readFile(book('', { checksum: () => 1 })), failsWith('damaged'));
  const lost = book('');
  new DataView(lost.buffer).setUint32(lost.length - 6, lost.length * 2, true); // where the list of files starts
  await assert.rejects(readFile(lost), failsWith('damaged'));
  const broken = real.slice();
  broken.fill(0xff, 1500, 2600);
  await assert.rejects(readFile(broken), failsWith('damaged'));
});

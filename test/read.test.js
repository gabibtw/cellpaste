import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { attribute, excel, libre, pasteEvent, sheets } from './dom.js';
import { readCells, readTable } from '../dist/index.js';

test('plain text: rows, columns, quotes and line breaks', () => {
  const rows = (text) => readCells({ text }).rows;
  assert.deepEqual(rows('a\tb\r\nc\td\r\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(rows('a\tb\nc'), [['a', 'b'], ['c', '']]);
  assert.deepEqual(rows('a\rb'), [['a'], ['b']]);
  assert.deepEqual(rows('"one\r\ntwo"\tx'), [['one\ntwo', 'x']]);
  assert.deepEqual(rows('"tab\there"\tx'), [['tab\there', 'x']]);
  assert.deepEqual(rows('"5"" pipe\nlong"\tx'), [['5" pipe\nlong', 'x']]);
  assert.deepEqual(rows('"A" grade\tB'), [['"A" grade', 'B']]);
  assert.deepEqual(rows('"A" grade\t"B"'), [['"A" grade', 'B']]);
  assert.deepEqual(rows('5" pipe\t6"'), [['5" pipe', '6"']]);
  assert.deepEqual(rows('"never closed\tx'), [['"never closed', 'x']]);
  assert.deepEqual(rows(' "a"\tb'), [[' "a"', 'b']]);
  assert.deepEqual(rows('\t\n\t'), [['', ''], ['', '']]);
  assert.deepEqual(rows('a\n\nb'), [['a'], [''], ['b']]);
  assert.deepEqual(rows(''), [['']]);
  assert.equal(readCells({ text: 'a' }).source, 'text');
});

test('plain text: numbers only when the separator is given', () => {
  assert.deepEqual(readCells({ text: '1.234,50\t007' }).values, [['1.234,50', '007']]);
  assert.deepEqual(readCells({ text: '1.234,50\t007' }, { decimal: ',' }).values, [[1234.5, '007']]);
});

test('Excel: text, numbers and dates are told apart', () => {
  const css = `
.xl65
	{mso-number-format:"\\@";}
.xl66
	{mso-number-format:"_-* \\#\\,\\#\\#0\\.00_-\\;\\\\-* \\#\\,\\#\\#0\\.00_-\\;_-* \\0022-\\0022??_-\\;_-\\@_-";}
.xl67
	{mso-number-format:"Short Date";}
.xl68
	{mso-number-format:"dd\\.mm";}
.xl69
	{text-align:center;}
.xl70
	{mso-number-format:Percent;}`;
  const sheet = readCells({
    html: excel(
      ` <tr height=20 style='height:15.0pt'>
  <td height=20 class=xl65 width=64 style='height:15.0pt;width:48pt'>01234</td>
  <td align=right>1234.5</td>
  <td class=xl66><span style='mso-spacerun:yes'>&nbsp;&nbsp;
  </span>1,234.50 </td>
  <td class=xl67 align=right>1/15/2027</td>
  <td class=xl68 align=right>15.01</td>
  <td>42</td>
  <td class=xl69>42</td>
  <td class=xl70 align=right>12.5%</td>
  <td align=center>TRUE</td>
  <td align=center>#N/A</td>
  <td></td>
 </tr>`,
      { css },
    ),
    text: 'ignored',
  });
  assert.equal(sheet.source, 'excel');
  assert.equal(sheet.decimal, '.');
  assert.deepEqual(sheet.rows, [['01234', '1234.5', '1,234.50', '1/15/2027', '15.01', '42', '42', '12.5%', 'TRUE', '#N/A', '']]);
  assert.deepEqual(sheet.values, [['01234', 1234.5, 1234.5, '1/15/2027', '15.01', '42', 42, 0.125, true, '#N/A', '']]);
});

test('Excel: the decimal separator comes from the clipboard, not from a guess', () => {
  const row = ' <tr><td align=right>1.234</td><td align=right>1.234,50</td></tr>';
  assert.deepEqual(readCells({ html: excel(row, { decimal: ',' }) }).values, [[1234, 1234.5]]);
  assert.deepEqual(readCells({ html: excel(row, { decimal: '.' }) }).values, [[1.234, '1.234,50']]);
});

test('Excel: source line breaks are spaces, <br> is a line break', () => {
  const sheet = readCells({
    html: excel(` <tr>
  <td>A long name that Excel
  wraps in the source</td>
  <td>first<br>
    second</td>
  <td>two<span style='mso-spacerun:yes'>&nbsp; </span>spaces</td>
  <td>fish &amp; <b>chips</b></td>
 </tr>`),
  });
  assert.deepEqual(sheet.rows, [['A long name that Excel wraps in the source', 'first\nsecond', 'two  spaces', 'fish & chips']]);
});

test('real clipboard contents of a Turkish Excel', () => {
  const read = (name) => readCells({ html: readFileSync(new URL(`fixtures/${name}.html`, import.meta.url), 'utf8'), text: 'ignored' });
  const sheet = read('excel-tr-1');
  assert.equal(sheet.source, 'excel');
  assert.deepEqual(sheet.values, [
    ['Ürünler <b> & "x"', '', '', 'iki\nsatir', ''],
    ['00417', 1234.5, 1234.5, '', 1500],
    [0.125, -1234.5, '15.01.2027', '15.01.2027', '15 Ocak 2027'],
    [42, -7.25, '42', true, 1234.5],
    ['a   b', '#SAYI/0!', '14:30', '15.01.2027 12:00', 5],
    ['Bu uzun baslik yandaki bos hucrelerin ustune tasiyor ve kaynakta satira bolunuyor', '', '', '', ''],
    ['1,23E+11', -1500, '00417', 1.23, '15.01'],
    ['son', '', '', '', 1],
  ]);
  assert.deepEqual(sheet.rows[2].slice(0, 2), ['12,5%', '-1.234,50 TL']);
  assert.equal(sheet.merges.length, 2);
  // accounting zero, currencies, text in an accounting column, FALSE
  assert.deepEqual(read('excel-tr-2').values, [[0, 1234.5], [12.5, -9.5], ['yok', false]]);
});

test('Excel: a shortened number does not pass for the whole one', () => {
  assert.deepEqual(readCells({ html: excel(' <tr><td align=right>1.23E+11</td></tr>') }).values, [['1.23E+11']]);
});

test('something after the table does not turn cells into plain text', () => {
  assert.equal(readCells({ html: `${excel(' <tr><td>a</td></tr>')}\u007f`, text: 'x' }).source, 'excel');
});

test('merged cells keep the columns in place', () => {
  const html = excel(` <tr><td colspan=2 rowspan=2>Team</td><td>C1</td></tr>
 <tr><td>C2</td></tr>
 <tr><td>A3</td><td>B3</td><td>C3</td></tr>
 <![if supportMisalignedColumns]>
 <tr height=0 style='display:none'><td width=64></td><td width=64></td><td width=64></td></tr>
 <![endif]>`);
  const sheet = readCells({ html });
  assert.deepEqual(sheet.rows, [['Team', '', 'C1'], ['', '', 'C2'], ['A3', 'B3', 'C3']]);
  assert.deepEqual(sheet.merges, [{ row: 0, column: 0, rowSpan: 2, columnSpan: 2 }]);
  assert.deepEqual(readCells({ html }, { fillMerged: true }).rows, [['Team', 'Team', 'C1'], ['Team', 'Team', 'C2'], ['A3', 'B3', 'C3']]);
});

test('text that runs over into empty neighbours is not a merge', () => {
  const html = excel(" <tr><td colspan=3 style='mso-ignore:colspan'>A long title</td></tr><tr><td>a</td><td>b</td><td>c</td></tr>");
  const sheet = readCells({ html }, { fillMerged: true });
  assert.deepEqual(sheet.rows, [['A long title', '', ''], ['a', 'b', 'c']]);
  assert.deepEqual(sheet.merges, []);
});

test('a rowspan that leaves the table is cut', () => {
  const sheet = readCells({ html: '<table><tr><td rowspan=50>a</td><td>b</td></tr><tr><td>c</td></tr></table>' });
  assert.deepEqual(sheet.rows, [['a', 'b'], ['', 'c']]);
});

test('Google Sheets: raw values win, dates stay as shown', () => {
  const td = (value, text, more = '') => `<td style="overflow:hidden" data-sheets-value="${attribute(value)}"${more}>${text}</td>`;
  const sheet = readCells({
    html: sheets(
      `<tr>${td({ 1: 2, 2: '01234' }, '01234')}${td({ 1: 3, 3: 1234.5678 }, '₺1.234,57')}${td({ 1: 3, 3: 0.125 }, '%12,5')}${td(
        { 1: 3, 3: 46037 },
        '15.01.2026',
        ` data-sheets-numberformat="${attribute({ 1: 5, 2: 'dd.mm.yyyy' })}"`,
      )}${td({ 1: 4, 4: 1 }, 'DOĞRU')}${td({ 1: 2, 2: 'b\nb  c' }, 'b<br/>b c')}${td({ 1: 3, 3: 1234.5 }, '1.234,50 TL')}<td></td></tr>`,
    ),
  });
  assert.equal(sheet.source, 'google-sheets');
  assert.deepEqual(sheet.rows, [['01234', '₺1.234,57', '%12,5', '15.01.2026', 'DOĞRU', 'b\nb  c', '1.234,50 TL', '']]);
  assert.deepEqual(sheet.values, [['01234', 1234.5678, 0.125, '15.01.2026', true, 'b\nb  c', 1234.5, '']]);
});

test('Google Sheets: a single cell comes without a table', () => {
  const html = `<meta charset='utf-8'><google-sheets-html-origin><style type="text/css"></style><span style="font-size:10pt" data-sheets-root="1" data-sheets-value="${attribute({ 1: 2, 2: 'a\nb' })}">a<br/>b</span>`;
  assert.deepEqual(readCells({ html, text: '"a\nb"' }).rows, [['a\nb']]);
});

test('Excel keeps old Google Sheets attributes, which must not replace the text', () => {
  const html = excel(` <tr><td data-sheets-value="${attribute({ 1: 2, 2: 'old' })}">new</td><td align=right data-sheets-value="${attribute({ 1: 3, 3: 5 })}">7</td></tr>`);
  const sheet = readCells({ html });
  assert.equal(sheet.source, 'excel');
  assert.deepEqual(sheet.values, [['new', 7]]);
});

test('LibreOffice: decimals come from sdval, in any locale', () => {
  const html = libre(`<tr><td height="17" align="left" data-sheets-value="${attribute({ 1: 2, 2: '01234' })}"><font face="Arial">01234</font></td>
<td align="right" sdval="1234,5" sdnum="1055;1055;#.##0,00" data-sheets-value="${attribute({ 1: 3, 3: 1234 })}">1.234,50</td>
<td align="right" sdval="46037" sdnum="1055;1055;GG.AA.YYYY">15.01.2026</td>
<td align="center" sdval="1" sdnum="1055;1055;BOOLEAN">DOĞRU</td></tr>`);
  const sheet = readCells({ html });
  assert.equal(sheet.source, 'libreoffice');
  assert.deepEqual(sheet.values, [['01234', 1234.5, '15.01.2026', true]]);
  assert.equal(sheet.rows[0][1], '1.234,50');
});

test('Word and web tables: paragraphs are lines, nested tables stay in their cell', () => {
  const html = '<table><tr><td><p class=MsoNormal>one<o:p></o:p></p><p class=MsoNormal>two</p></td><td><br></td><td><table><tr><td>x</td></tr></table></td><td><pre>a  b</pre></td></tr></table>';
  const sheet = readCells({ html });
  assert.deepEqual(sheet.rows, [['one\ntwo', '', 'x', 'a  b']]);
  assert.equal(sheet.source, 'html');
});

test('a table inside an article does not hide the rest of the text', () => {
  assert.deepEqual(readCells({ html: '<p>Hello</p><table><tr><td>a</td></tr></table>', text: 'Hello\na' }).rows, [['Hello'], ['a']]);
  assert.deepEqual(readCells({ html: '<p>no table</p>', text: 'no table' }).source, 'text');
});

test('scripts in the clipboard do not run and do not end up in the text', () => {
  const html = '<table><tr><td>a<script>globalThis.hacked = true</script><img src=x onerror="globalThis.hacked = true"></td></tr></table>';
  assert.deepEqual(readCells({ html }).rows, [['a']]);
  assert.equal(globalThis.hacked, undefined);
});

test('events, empty clipboards and tables on the page', () => {
  assert.deepEqual(readCells(pasteEvent('', 'a\tb')).rows, [['a', 'b']]);
  assert.deepEqual(readCells({ clipboardData: null }).rows, [['']]);
  document.body.innerHTML = '<table><thead><tr><th>No</th></tr></thead><tbody><tr><td> 007 </td></tr></tbody></table>';
  assert.deepEqual(readTable(document.querySelector('table')).rows, [['No'], ['007']]);
});

test('large pastes are quick', () => {
  const text = Array.from({ length: 200_000 }, (_, i) => `"${i}\t"x\ty""`).join('\n');
  const start = performance.now();
  assert.equal(readCells({ text }).rows.length, 200_000);
  assert.ok(performance.now() - start < 3000);
});

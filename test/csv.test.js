import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FileError, readFile } from '../dist/file.js';

const fixture = (name) => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const bytes = (text) => new TextEncoder().encode(text);
const read = (text, options) => readFile(bytes(text), { locale: 'en-US', ...options });
const rowsOf = async (text, options) => (await read(text, options)).rows;
const failsWith = (code) => (error) => error instanceof FileError && error.code === code;

/** Writes text the way old programs do. TextEncoder only knows UTF-8. */
function encode(text, encoding) {
  const codes = new Map();
  const decoder = new TextDecoder(encoding);
  for (let a = 0; a < 256; a++) {
    const one = decoder.decode(Uint8Array.of(a));
    if (one.length === 1 && one !== '\ufffd') codes.set(one, [a]);
  }
  for (let a = 129; a < 255; a++) {
    for (let b = 64; b < 255; b++) {
      const two = decoder.decode(Uint8Array.of(a, b));
      if (two.length === 1 && !codes.has(two)) codes.set(two, [a, b]);
    }
  }
  return new Uint8Array([...text].flatMap((letter) => codes.get(letter) ?? assert.fail(`no ${letter} in ${encoding}`)));
}

const EXCEL = [
  ['Kod', 'Ad', 'Fiyat', 'Tarih', 'Not', 'Evet'],
  ['00417', 'Şığİüöç', '1234,5000', '00/mm/2027', 'iki\nsatir', 'DOĞRU'],
  ['8,69E+12', 'a;b "c", d', '-7,25', '', '"tirnak"', 'YANLIŞ'],
  ['', '', '', '', '', ''],
  ['', ' bosluklu ', '#SAYI/0!', '', 'sekme\tli', ''],
  ['3" vida', '€ 日本', '', '', '', ''],
];

test('the three ways a Turkish Excel saves a sheet as text', async () => {
  const unicode = await readFile(fixture('excel-tr-unicode.txt'), { locale: 'tr' });
  assert.deepEqual(unicode.rows, EXCEL);
  assert.deepEqual([unicode.separator, unicode.encoding], ['\t', 'utf-16le']);
  const utf8 = await readFile(fixture('excel-tr-utf8.csv'), { locale: 'en-US' });
  assert.deepEqual(utf8.rows, EXCEL);
  assert.deepEqual([utf8.separator, utf8.encoding], [';', 'utf-8']);
  // Excel itself replaces letters that are not in the old encoding.
  const old = EXCEL.map((row) => row.map((cell) => cell.replace('日本', '??')));
  for (const locale of ['tr', 'en-US', 'de']) {
    const ansi = await readFile(fixture('excel-tr.csv'), { locale });
    assert.deepEqual(ansi.rows, old, locale);
    assert.deepEqual([ansi.separator, ansi.encoding], [';', 'windows-1254']);
  }
});

test('the result has the same shape as that of an .xlsx file', async () => {
  const sheet = await readFile(new File(['a;b\r\n\r\n1;2,5;\r\n;;;\r\n'], 'Orders 2027.01.csv'), { locale: 'en-US' });
  assert.deepEqual(sheet, {
    rows: [['a', 'b'], ['', ''], ['1', '2,5']],
    values: [['a', 'b'], ['', ''], ['1', '2,5']],
    merges: [], source: 'csv', name: 'Orders 2027.01', sheets: ['Orders 2027.01'],
    rowNumbers: [1, 2, 3], columnNames: ['A', 'B'], hidden: { rows: 0, columns: 0 }, unformatted: [], separator: ';', encoding: 'utf-8',
  });
  assert.deepEqual((await read('\n\n')).rows, []);
});

test('numbers only when the decimal separator is given', async () => {
  const sheet = await read('007;1.234,50;5;x', { decimal: ',' });
  assert.deepEqual(sheet.values, [['007', 1234.5, 5, 'x']]);
  assert.deepEqual([sheet.rows[0][1], sheet.decimal], ['1.234,50', ',']);
  // French programs group digits with a space that does not break.
  const french = await read('1\u00a0234,5;x', { decimal: ',' });
  assert.deepEqual([french.rows, french.values], [[['1 234,5', 'x']], [[1234.5, 'x']]]);
});

test('finds the separator', async () => {
  for (const [text, separator] of [
    ['a,b\n1,2', ','], ['a;b\n1;2', ';'], ['a\tb\n1\t2', '\t'], ['a|b\n1|2', '|'],
    ['1;2,5\n3;4,5', ';'], ['name;price\nx;1,5', ';'], ['Report, January\n\nname;price\nx;1,5', ';'],
    ['name,note\nA,"x;y;z"\nB,"1;2"', ','], ['"a;b",c\n"d;e",f', ','], ['a,b\n1\n2,3', ','], ['a,b\n  \n  \n  \n1,2', ','],
    ['name\nA, B\nC\nD', undefined], ['name', undefined], ['price\n1,5\n2,5', undefined], ['a,b\n1,5\n2,5', ','],
  ]) assert.equal((await read(text)).separator, separator, JSON.stringify(text));
  // Without a header it depends on how people write decimals.
  assert.deepEqual(await rowsOf('1,5\n2,5', { locale: 'de' }), [['1,5'], ['2,5']]);
  assert.deepEqual(await rowsOf('1,5\n2,5'), [['1', '5'], ['2', '5']]);
  assert.deepEqual(await rowsOf('1,5\n2,5', { locale: 'de', separator: ',' }), [['1', '5'], ['2', '5']]);
  assert.deepEqual(await rowsOf('a:b\n1:2', { separator: ':' }), [['a', 'b'], ['1', '2']]);
  for (const separator of ['', ';;', '"', '\n']) await assert.rejects(read('a', { separator }), RangeError);
});

test('what programs write for Excel: sep=; and ="00417"', async () => {
  const sheet = await read('sep=|\r\nCode|Name\r\n="00417"|x, y\r\n"=""0""""8"""|="a"b"');
  assert.deepEqual(sheet.rows, [['Code', 'Name'], ['00417', 'x, y'], ['0"8', '="a"b"']]);
  assert.deepEqual(sheet.rowNumbers, [1, 2, 3]);
  assert.deepEqual(await rowsOf('\ufeffsep=,\n1,2'), [['1', '2']]);
  // The line counts even if another separator looks likelier, but not if you name one yourself.
  assert.deepEqual(await rowsOf('SEP=:\na:b;c\n1:2;3'), [['a', 'b;c'], ['1', '2;3']]);
  assert.deepEqual(await rowsOf('sep=:\na:b;c', { separator: ';' }), [['a:b', 'c']]);
});

test('quotes, line breaks and spaces', async () => {
  assert.deepEqual(await rowsOf('"a, b", "c, ""d""","x\r\ny"\r\n"A" grade,3" pipe, z '), [['a, b', 'c, "d"', 'x\ny'], ['"A" grade', '3" pipe', ' z ']]);
  assert.deepEqual(await rowsOf('a,b\r1,2\r'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(await rowsOf('a,b\n"never closed,2\n3,4'), [['a', 'b'], ['"never closed', '2'], ['3', '4']]);
});

test('old encodings are chosen by language', async () => {
  for (const [locale, encoding, text] of [
    ['de-DE', 'windows-1252', 'Größe;Übergröße;5 €'], ['fr', 'windows-1252', 'Prénom;Où ça;Œuvre'], ['is', 'windows-1252', 'Þór;Ýmir;Guð'],
    ['tr-TR', 'windows-1254', 'Şehir;İlçe;ığüöç'], ['en-GB', 'windows-1254', 'Şehir;İlçe;ığüöç'],
    ['pl', 'windows-1250', 'Łódź;Gdańsk;żółć'], ['cs', 'windows-1250', 'Příjmení;Město;Číslo'], ['hu', 'windows-1250', 'Győr;Műszaki;Ű'],
    ['ru-RU', 'windows-1251', 'Город;Цена;Ёлка'], ['uk', 'windows-1251', 'Київ;Їжа;Ґанок'], ['sr-Cyrl', 'windows-1251', 'Град;Цена;Ђ'], ['sr-Latn', 'windows-1250', 'Grad;Šabac;Đ'],
    ['el', 'windows-1253', 'Αθήνα;Τιμή;Ώρα'], ['he', 'windows-1255', 'עיר;מחיר;שם'], ['ar', 'windows-1256', 'مدينة;سعر;اسم'], ['lt', 'windows-1257', 'Šiauliai;Žemė;ąčę'],
    ['th', 'windows-874', 'เมือง;ราคา;ชื่อ'], ['ja', 'shift_jis', '都市;価格;名前カナ'], ['ko', 'euc-kr', '도시;가격;이름'], ['zh-CN', 'gb18030', '城市;价格;名称'], ['zh-TW', 'big5', '城市;價格;名稱'],
  ]) {
    const sheet = await readFile(encode(text, encoding), { locale });
    assert.deepEqual([sheet.rows[0], sheet.encoding], [text.split(';'), encoding], locale);
    // The same letters in UTF-8 never depend on the language.
    assert.equal((await readFile(bytes(text), { locale: 'en-US' })).encoding, 'utf-8');
  }
});

test('an encoding that is given, a mark that says otherwise, damaged letters', async () => {
  const russian = encode('Город;Цена', 'windows-1251');
  assert.deepEqual((await readFile(russian, { locale: 'en-US', encoding: 'windows-1251' })).rows, [['Город', 'Цена']]);
  assert.equal((await readFile(bytes('\ufeffŞ'), { encoding: 'windows-1254' })).rows[0][0], 'Ş');
  await assert.rejects(read('a', { encoding: 'nope' }), RangeError);
  const damaged = await readFile(new Uint8Array([...bytes('Çığ;Şöför;'), 0xc5, ...bytes(';x')]));
  assert.deepEqual([damaged.rows[0], damaged.encoding], [['Çığ', 'Şöför', '\ufffd', 'x'], 'utf-8']);
  const broken = await readFile(new Uint8Array([...bytes('\ufeffa;'), 0xc5, 0x3b, 0xc5]));
  assert.deepEqual([broken.rows[0], broken.encoding], [['a', '\ufffd', '\ufffd'], 'utf-8']);
  const marked = (text) => new Uint8Array(Uint16Array.from(text, (letter) => letter.charCodeAt(0)).buffer);
  assert.deepEqual((await readFile(marked('a\tŞ\n1\t2'))).rows, [['a', 'Ş'], ['1', '2']]);
  assert.deepEqual((await readFile(marked('a\tŞ\n1\t2').map((_, i, all) => all[i ^ 1]))).encoding, 'utf-16be');
  assert.deepEqual((await readFile(marked('\ufeffŞ\ta').map((_, i, all) => all[i ^ 1]))).rows, [['Ş', 'a']]);
});

test('letters that cannot be read are an error, not wrong letters', async () => {
  await assert.rejects(readFile(fixture('excel-tr-msdos.csv'), { locale: 'tr' }), failsWith('encoding'));
  await assert.rejects(readFile(fixture('excel-tr-mac.csv'), { locale: 'tr' }), failsWith('encoding'));
  await assert.rejects(readFile(encode('Ürün;Ad\r1;2\r', 'windows-1254'), { locale: 'tr' }), failsWith('encoding'));
  await assert.rejects(readFile(encode('都市;データ', 'shift_jis'), { locale: 'de' }), failsWith('encoding'));
});

test('large files, and small ones that want to be large', async () => {
  const row = (i) => `${i};Ürün ${i};"a ""b"" ${i}";1.234,5;15.01.2027\r\n`;
  const start = performance.now();
  const sheet = await read(Array.from({ length: 100_000 }, (_, i) => row(i)).join(''));
  assert.equal(sheet.rows.length, 100_000);
  assert.deepEqual(sheet.rows[99_999], ['99999', 'Ürün 99999', 'a "b" 99999', '1.234,5', '15.01.2027']);
  assert.ok(performance.now() - start < 3000);
  await assert.rejects(read(`${';'.repeat(10_000)}x${'\n;x'.repeat(10_000)}`), failsWith('too-large'));
  await assert.rejects(read('a;b\n1;2', { maxCells: 3 }), failsWith('too-large'));
});

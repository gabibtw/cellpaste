# cellpaste

[![npm](https://img.shields.io/npm/v/cellpaste?label=npm)](https://www.npmjs.com/package/cellpaste)
[![downloads](https://img.shields.io/npm/d18m/cellpaste)](https://www.npmjs.com/package/cellpaste)
[![tests](https://img.shields.io/github/actions/workflow/status/gabibtw/cellpaste/test.yml?branch=main&label=tests)](https://github.com/gabibtw/cellpaste/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/cellpaste)](LICENSE)

Copy and paste cells between web pages and Excel, Google Sheets or LibreOffice, and read `.xlsx` and CSV files, without breaking them.

**[Try the demo](https://gabibtw.github.io/cellpaste/)** · [Türkçe](#türkçe)

- **Paste:** turn what people copied from a spreadsheet into rows and columns, or straight into your form fields.
- **Copy:** put a table on the clipboard so that `01234` stays `01234`, long numbers keep their digits and `3-4` does not become a date.
- **Open a file:** read an `.xlsx` or CSV file and get the same result as from a paste.
- No dependencies, TypeScript types included, runs in the browser. Nothing leaves the page.

```sh
npm install cellpaste
```

Or without a build step:

```html
<script type="module">
  import { readCells } from 'https://cdn.jsdelivr.net/npm/cellpaste@0.4/dist/index.js';
</script>
```

## Read a paste

```js
import { readCells } from 'cellpaste';

document.addEventListener('paste', (event) => {
  const sheet = readCells(event);
  sheet.rows;    // [['00417', '1.234,50'], ['00418', '-7,25']]   as shown in the spreadsheet
  sheet.values;  // [['00417', 1234.5],     ['00418', -7.25]]     real numbers and booleans
  sheet.decimal; // ','
  sheet.source;  // 'excel', 'google-sheets', 'libreoffice', 'html' or 'text'
  sheet.merges;  // [{ row, column, rowSpan, columnSpan }]
});
```

Why not split the text at tabs yourself? Because these go wrong:

| In the spreadsheet | What `readCells` does |
| --- | --- |
| `1.234` | Excel tells the clipboard which decimal separator it uses, so this is 1234 in Germany and 1.234 in the US. No guessing. |
| `01234`, `007` | Stays text in `values`. |
| Merged cells | The other cells stay in their own columns. Use `fillMerged: true` to repeat the content. |
| A cell with two lines | One cell with a `\n`, not two rows. |
| A date | Stays as shown. It is never turned into a number such as 46037. |

Plain text does not say which decimal separator it uses, so its numbers stay text until you say so: `readCells(event, { decimal: ',' })`.

If you do not know it either, look at the other cells of the column. One `12,5` or `1.234,56` settles how to read all the `1.234`:

```js
import { findDecimal, parseNumber, readCells } from 'cellpaste';

const sheet = readCells(event);
const prices = sheet.rows.slice(1).map((row) => row[2]);
const decimal = sheet.decimal ?? findDecimal(prices); // ',' or '.'
if (decimal) prices.map((price) => parseNumber(price, decimal));
else askWhichOne();
```

`findDecimal` returns `undefined` if no cell proves anything, or if the cells contradict each other. Only give it columns that hold numbers: `15.01` may be a day and `14.30` a time.

`readCells` also takes a `DataTransfer` (for drag and drop) or `{ html, text }`. `readTable(element)` reads a `<table>` on your page.

## Paste into a form

```js
import { pasteIntoFields } from 'cellpaste';

const stop = pasteIntoFields(document.querySelector('#order-lines'), {
  row: 'tr',                   // the element that holds one row of fields
  addRow: () => addOrderLine(), // optional: called while more rows are needed
  onFill: ({ filled, skipped }) => {
    // skipped: [{ row: 1, column: 2, text: 'box', reason: 'invalid' }]
  },
});
```

Filling starts at the field that has the focus. Checkboxes, selects and number fields get proper values, and React and other frameworks see the change. Cells that do not fit are reported in `skipped`: `no-field`, `locked` (disabled or read-only) or `invalid`. A single value pasted into a text field works as it always did.

If your rows live in state, `readCells(event).rows` in your own `onPaste` is the simpler way.

## Copy to a spreadsheet

```js
import { copyCells } from 'cellpaste';

button.addEventListener('click', () =>
  copyCells([
    ['Code', 'Price', 'Date'],
    ['01234', 1234.5, new Date(2027, 0, 15)],
  ]),
);
```

Strings are sent as text, numbers as numbers, dates as dates. So `'=1+1'` is not sent as a formula, and `1234.5` is marked so that it does not depend on the language of the spreadsheet. Integers with more than 15 digits are sent as text, because spreadsheets replace the rest with zeros.

Call `copyCells` directly from a click or a key press; browsers refuse it elsewhere. Inside your own `copy` or `dragstart` handler use `writeCells(event, rows)`. `toClipboard(rows)` gives you the `{ html, text }` itself.

## Read an Excel or CSV file

```js
import { readFile } from 'cellpaste/file';

input.addEventListener('change', async () => {
  const sheet = await readFile(input.files[0]);
  sheet.rows;        // [['00417', '1.234,50', '15.01.2027']]   as Excel shows them
  sheet.values;      // [['00417', 1234.5, '2027-01-15']]       real numbers, dates always written the same way
  sheet.name;        // 'Orders'
  sheet.sheets;      // ['Orders', 'Prices']                    the visible sheets
  sheet.rowNumbers;  // [1, 2, 5]                               to tell people which row is wrong
  sheet.unformatted; // [{ row, column, format }]               cells whose number format is not supported
});
```

`decimal` and `merges` are there too, so code that handles a paste can handle a file. This is a separate part: if you do not import `cellpaste/file`, it is not loaded.

| Option | |
| --- | --- |
| `sheet` | Name or index. The first visible sheet by default. |
| `locale` | Language for numbers and dates, such as `'de-DE'`. The language of the browser by default. |
| `includeHidden` | Hidden and filtered rows and hidden columns are left out, as in a paste. `true` reads them. |
| `fillMerged` | Repeats the content of merged cells. |
| `maxCells` | A larger sheet is refused. 5 million by default. |
| `separator`, `encoding`, `decimal` | Only for [CSV files](#csv-files). |

- `417` shown as `00417` stays `'00417'`, in `values` too.
- An error such as `#DIV/0!` stays visible. It does not turn into an empty cell.
- A number format that is not supported, such as fractions, is never guessed: you get the plain number, and the cell is listed in `unformatted`.
- Numbers without a format are given in full, where Excel shortens them to `1.23E+11`.
- Formulas give the result that was saved in the file. Nothing is calculated, so they are empty if the program that wrote the file saved no results.

### CSV files

`readFile` takes CSV files too, and the text files that Excel saves. `source` is `'csv'` then, and `separator` and `encoding` tell you how the file was read.

- **Separator:** in Turkey, Germany and many other countries Excel writes semicolons instead of commas. Commas, semicolons, tabs and `|` are recognized, and so is a first line such as `sep=;`.
- **Letters:** UTF-8 and UTF-16 are recognized. Excel's plain "CSV" is in an older encoding that the file does not name. It is chosen by `locale`: with `'tr-TR'` you get `Şığ`, not `Þýð`. This is the one thing that can come out wrong, for example with a Polish file in a German browser. Let people choose the `encoding` if that happens to you.
- **Numbers:** a CSV file does not say whether `1.234` is a thousand or a little more than one, so numbers stay text in `values`. With `decimal: ','` or `'.'` they become numbers, except for codes such as `00417`. [`findDecimal`](#read-a-paste) finds out which one it is if a cell proves it.
- `="00417"`, a trick to make Excel keep the zeros, is read as `00417`.
- A file whose letters cannot be read, such as one saved as "CSV (MS-DOS)", is refused with the code `encoding` in most cases. Saving it as "CSV UTF-8" helps.

### Errors

If a file cannot be read, you get a `FileError` whose `code` is `xls` (old format), `password`, `not-xlsx` (neither `.xlsx` nor CSV), `damaged`, `too-large`, `no-sheet` or `encoding`. Old `.xls` files, colours and images are not read, and files cannot be written.

It needs no page, so it also runs in a Web Worker and in Node.js. Use a worker for large files. Browsers: Chrome and Edge 92, Firefox 113, Safari 16.4 or later.

## Good to know

- Excel only puts on the clipboard what it displays. A cell that shows a rounded `3.14` arrives as 3.14, and `1.23E+11` stays text because most of its digits are missing. Give the cell a number format before copying. Google Sheets and LibreOffice pass on the full number.
- Hidden and filtered rows are not on Excel's clipboard.
- Dates arrive as the text that was shown, in the format of the sheet. A date field only accepts them as `2027-01-15`; anything else is reported as `invalid`.
- Only text is read from a paste. Colours, formulas and images are not.
- Filling several fields cannot be undone with Ctrl+Z.
- `parseNumber('1.234,50 ₺', ',')` is exported too. It returns `undefined` for anything that is not a number, such as `007` or `12:30`.
- The tests need Node.js 22 or later: `npm test`. `npm run demo` starts the demo. `npm run test:browsers -- firefox` tries the library in a real browser; `npx playwright install firefox` downloads it first.

## Türkçe

Web sayfaları ile Excel, Google Sheets ve LibreOffice arasında hücreleri bozmadan kopyalayıp yapıştırır.

- **Yapıştırma:** tablodan kopyalananı satır ve sütunlara ayırır ya da doğrudan form kutularına dağıtır.
- **Kopyalama:** tabloyu panoya öyle koyar ki `01234` sıfırını, uzun numaralar basamaklarını korur, `3-4` tarihe dönmez.
- **Dosya açma:** `.xlsx` ve CSV dosyalarını okur, yapıştırmayla aynı sonucu verir.

```js
import { copyCells, pasteIntoFields, readCells } from 'cellpaste';

// Yapıştırılanı oku
document.addEventListener('paste', (event) => {
  const { rows, values } = readCells(event);
  // rows:   [['00417', '1.234,50']]  göründüğü gibi
  // values: [['00417', 1234.5]]      gerçek sayılarla
});

// Form kutularına dağıt; sığmayanlar skipped içinde bildirilir
pasteIntoFields(document.querySelector('form'), {
  onFill: ({ filled, skipped }) => console.log(filled, skipped),
});

// Excel'e yapıştırılacak biçimde kopyala
dugme.addEventListener('click', () => copyCells([['01234', 1234.5, new Date()]]));
```

Ondalık işareti tahmin edilmez: Excel bunu panoya yazar, kütüphane oradan okur. Düz metinde bu bilgi olmadığı için sayılar metin kalır; `readCells(event, { decimal: ',' })` ile belirtebilirsiniz. Hangisi olduğunu siz de bilmiyorsanız `findDecimal(sutun)` aynı sütunda kanıt arar: tek bir `12,5` ya da `1.234,56` yeter. Kanıt yoksa ya da hücreler çelişiyorsa `undefined` döner, o zaman kullanıcıya sorun. Excel panoya yalnızca ekranda görüneni koyar. Basamakları eksik olan `1,23E+11` bu yüzden sayı sayılmaz, metin kalır; kopyalamadan önce hücreye sayı biçimi verin.

### Excel ve CSV dosyası okuma

```js
import { readFile } from 'cellpaste/file';

const sheet = await readFile(input.files[0], { locale: 'tr-TR' });
sheet.rows;        // [['00417', '1.234,50', '15.01.2027']]  Excel'de göründüğü gibi
sheet.values;      // [['00417', 1234.5, '2027-01-15']]      gerçek sayılarla
sheet.rowNumbers;  // [1, 2, 5]                              dosyadaki satır numaraları
sheet.unformatted; // sayı biçimi tanınmayan hücreler
```

Gizli ve filtrelenmiş satırlar atlanır, `includeHidden: true` ile okunur. `#DIV/0!` gibi hatalar boş hücreye dönmez, görünür kalır. Tanınmayan sayı biçimi tahmin edilmez: düz sayı verilir ve hücre `unformatted` içinde bildirilir. Dosya okunamazsa `FileError` gelir; nedeni `code` alanındadır (`xls`, `password`, `not-xlsx`, `damaged`, `too-large`, `no-sheet`, `encoding`). Eski `.xls` dosyaları, renkler ve resimler okunmaz, dosya yazılmaz.

CSV dosyasında ayırıcı (`;`, `,`, sekme, `|`) ve UTF-8 kendiliğinden tanınır. Excel'in eski türdeki "CSV" dosyası harflerinin hangi kodlamada olduğunu söylemez; `locale: 'tr-TR'` ile `Şığ` doğru okunur, gerekirse `encoding` ile belirtebilirsiniz. CSV `1.234` sayısının bin mi, bir küsur mu olduğunu da söylemez; bu yüzden sayılar metin kalır, `decimal: ','` verirseniz sayıya döner. Başında sıfır olan kodlar her durumda metin kalır.

## License

MIT

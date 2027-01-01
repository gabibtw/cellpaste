# cellpaste

Copy and paste cells between web pages and Excel, Google Sheets or LibreOffice, without breaking them.

**[Try the demo](https://gabibtw.github.io/cellpaste/)** · [Türkçe](#türkçe)

- **Paste:** turn what people copied from a spreadsheet into rows and columns, or straight into your form fields.
- **Copy:** put a table on the clipboard so that `01234` stays `01234`, long numbers keep their digits and `3-4` does not become a date.
- No dependencies, TypeScript types included, runs in the browser. Nothing leaves the page.

```sh
npm install cellpaste
```

Or without a build step:

```html
<script type="module">
  import { readCells } from 'https://cdn.jsdelivr.net/npm/cellpaste@0.1/dist/index.js';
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

## Good to know

- Excel only puts on the clipboard what it displays. A cell that shows a rounded `3.14` arrives as 3.14, and `1.23E+11` stays text because most of its digits are missing. Give the cell a number format before copying. Google Sheets and LibreOffice pass on the full number.
- Hidden and filtered rows are not on Excel's clipboard.
- Dates arrive as the text that was shown, in the format of the sheet. A date field only accepts them as `2027-01-15`; anything else is reported as `invalid`.
- Only text is read. Colours, formulas and images are not.
- Filling several fields cannot be undone with Ctrl+Z.
- `parseNumber('1.234,50 ₺', ',')` is exported too. It returns `undefined` for anything that is not a number, such as `007` or `12:30`.
- The tests need Node.js 22 or later: `npm test`. `npm run demo` starts the demo.

## Türkçe

Web sayfaları ile Excel, Google Sheets ve LibreOffice arasında hücreleri bozmadan kopyalayıp yapıştırır.

- **Yapıştırma:** tablodan kopyalananı satır ve sütunlara ayırır ya da doğrudan form kutularına dağıtır.
- **Kopyalama:** tabloyu panoya öyle koyar ki `01234` sıfırını, uzun numaralar basamaklarını korur, `3-4` tarihe dönmez.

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

Ondalık işareti tahmin edilmez: Excel bunu panoya yazar, kütüphane oradan okur. Düz metinde bu bilgi olmadığı için sayılar metin kalır; `readCells(event, { decimal: ',' })` ile belirtebilirsiniz. Excel panoya yalnızca ekranda görüneni koyar. Basamakları eksik olan `1,23E+11` bu yüzden sayı sayılmaz, metin kalır; kopyalamadan önce hücreye sayı biçimi verin.

## License

MIT

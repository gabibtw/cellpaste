import type { Locale } from './format.ts';
import { parseText } from './text.ts';

/** The letters of the file cannot be read. */
export class EncodingError extends Error {}

export interface Csv {
  rows: string[][];
  separator: string | undefined;
  encoding: string;
}

/** Reads text with separators. Returns undefined for files that are something else. */
export function readCsv(
  bytes: Uint8Array<ArrayBuffer>,
  locale: Locale,
  wanted: { separator: string | undefined; decoder: TextDecoder | undefined },
): Csv | undefined {
  const { encoding, text } = decode(bytes, locale.tag, wanted.decoder);
  // Pictures and programs are full of control characters. The others are PDF, RTF, web pages and XML.
  if (/[\0-\x08\x0e-\x19\x1c-\x1f]/.test(text.slice(0, 4096))) return undefined;
  if (/^(?:%PDF-|\{\\rtf|\s*<(?:!doctype|!--|\?xml|html|head|meta|body|style|script|table|div|svg)\b)/i.test(text)) return undefined;
  if (encoding.isGuess && isGarbled(text)) throw new EncodingError('The letters in this file cannot be read.');

  // Excel understands a first line such as "sep=;" and does not show it.
  const hint = /^sep=([^\r\n])(?:\r\n?|\n|$)/i.exec(text);
  const content = (hint ? text.slice(hint[0].length) : text).replaceAll('\u00a0', ' ');
  const separator = wanted.separator ?? hint?.[1] ?? findSeparator(content.slice(0, 50_000), locale);
  const rows = parseText(content, separator ?? '');
  for (const row of rows) row.forEach((cell, column) => cell.startsWith('="') && (row[column] = fixedText(cell)));
  return { rows, separator, encoding: encoding.name };
}

/** ="00417" is how programs make Excel keep the zeros. */
function fixedText(cell: string): string {
  const inner = /^="((?:[^"]|"")*)"$/.exec(cell)?.[1];
  return inner === undefined ? cell : inner.replaceAll('""', '"');
}

interface Decoded {
  text: string;
  encoding: { name: string; isGuess: boolean };
}

function decode(bytes: Uint8Array<ArrayBuffer>, language: string, wanted: TextDecoder | undefined): Decoded {
  const [a, b, c] = bytes;
  const use = (decoder: TextDecoder, isGuess = false): Decoded => ({ text: decoder.decode(bytes), encoding: { name: decoder.encoding, isGuess } });
  // The mark at the start, or the empty half of the first letter.
  if ((a === 0xff && b === 0xfe) || (a && b === 0)) return use(new TextDecoder('utf-16le'));
  if ((a === 0xfe && b === 0xff) || (a === 0 && b)) return use(new TextDecoder('utf-16be'));
  const isMarked = a === 0xef && b === 0xbb && c === 0xbf;
  if (wanted && !isMarked) return use(wanted);

  const utf8 = use(new TextDecoder());
  if (isMarked || isUtf8(utf8.text)) return utf8;
  // Everything else depends on the computer that wrote the file, and the file does not say which one that was.
  const guess = use(new TextDecoder(encodingOf(language)), true);
  // Only Icelandic has these letters. Elsewhere they are what Turkish looks like: "Þeker" is "Şeker".
  const isTurkish = guess.encoding.name === 'windows-1252' && /[ÐÞðþ]/.test(guess.text) && !/^(is|fo)\b/.test(language);
  return isTurkish ? use(new TextDecoder('windows-1254'), true) : guess;
}

/** UTF-8 is recognized by its own pattern. A few damaged letters do not make it something else. */
function isUtf8(text: string): boolean {
  let whole = 0;
  let lost = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0xfffd) lost++;
    else if (code > 127) whole++;
  }
  return lost <= whole;
}

/** Letters that no one types, or the line ends of old Macs, which had encodings of their own. */
function isGarbled(text: string): boolean {
  return /[\x80-\x9f\ufffd]/.test(text) || (text.includes('\r') && !text.includes('\n'));
}

const ENCODINGS: [languages: RegExp, encoding: string][] = [
  [/^(tr|az)$/, 'windows-1254'],
  [/^(pl|cs|sk|hu|ro|hr|sl|bs|sq|sr)$/, 'windows-1250'],
  [/^(ru|uk|bg|be|mk|kk|ky|mn|tg|tt)$/, 'windows-1251'],
  [/^el$/, 'windows-1253'],
  [/^(he|yi)$/, 'windows-1255'],
  [/^(ar|fa|ur)$/, 'windows-1256'],
  [/^(lt|lv|et)$/, 'windows-1257'],
  [/^vi$/, 'windows-1258'],
  [/^th$/, 'windows-874'],
  [/^ja$/, 'shift_jis'],
  [/^ko$/, 'euc-kr'],
];

/** What Windows uses in countries with this language. */
function encodingOf(tag: string): string {
  const { language, script } = new Intl.Locale(tag).maximize();
  if (language === 'zh') return script === 'Hant' ? 'big5' : 'gb18030';
  if (language === 'sr' && script === 'Cyrl') return 'windows-1251';
  return ENCODINGS.find(([languages]) => languages.test(language))?.[1] ?? 'windows-1252';
}

/** The separator that occurs in most lines. In "1;2,5" both do, and then the comma belongs to the number. */
function findSeparator(sample: string, locale: Locale): string | undefined {
  const lines = sample
    .replace(/(^|[\t;|,\r\n]) *"(?:[^"]|"")*"(?=[\t;|,\r\n]|$)/g, '$1x')
    .split(/[\r\n]+/)
    .filter((line) => /[^\t;|,\s]/.test(line));
  let best: string | undefined;
  let most = Math.max(1, lines.length / 2);
  for (const separator of [',', '|', ';', '\t']) {
    const count = lines.filter((line) => line.includes(separator)).length;
    if (count >= most) [best, most] = [separator, count];
  }
  // "Price", "1,5", "2,5" is one column of numbers, not two columns.
  const isOneColumn =
    best === ',' &&
    lines.every((line) => !line.includes(',') || /^\s*[-+]?\d[\d.]*,\d+\s*$/.test(line)) &&
    (locale.decimal === ',' || !lines[0]!.includes(','));
  return isOneColumn ? undefined : best;
}

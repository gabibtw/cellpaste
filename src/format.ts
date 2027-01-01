import type { Decimal } from './number.ts';
import type { Value } from './read.ts';
import { BOOLEANS } from './words.ts';

/** How a computer set to some language writes numbers and dates. */
export interface Locale {
  tag: string;
  decimal: Decimal;
  group: string;
  /** Stands in for "/" in date formats. */
  dateSeparator: string;
  /** Number format of a short date: "d.mm.yyyy". */
  shortDate: string;
  /** "hh" where a clock shows 05:00, "h" where it shows 5:00. */
  hour: 'h' | 'hh';
  booleans: readonly [yes: string, no: string];
}

export interface Shown {
  text: string;
  value: Value;
}

export interface Format {
  code: string;
  /** Undefined if this format is not supported. */
  number(value: number): Shown | undefined;
  text(value: string): string;
}

export function localeOf(wanted: string | undefined): Locale {
  const tag = wanted ?? new Intl.NumberFormat().resolvedOptions().locale;
  const numbers = new Intl.NumberFormat(tag, { numberingSystem: 'latn' }).formatToParts(-12345.6);
  const part = (type: string) => numbers.find((item) => item.type === type)?.value;
  const date = new Intl.DateTimeFormat(tag, { dateStyle: 'short', timeZone: 'UTC', calendar: 'gregory', numberingSystem: 'latn' });
  const pieces = date.formatToParts(Date.UTC(2027, 1, 3));
  const separator = pieces.find((item, index) => index > 0 && item.type === 'literal')?.value.replace(/[\s\u200e\u200f]/g, '') || '/';
  const shortDate = pieces
    .map(({ type, value }) => (type === 'year' ? 'yyyy' : type === 'month' ? 'm'.repeat(value.length) : type === 'day' ? 'd'.repeat(value.length) : ''))
    .filter(Boolean)
    .join(`"${separator}"`);
  const time = new Intl.DateTimeFormat(tag, { timeStyle: 'short', timeZone: 'UTC', numberingSystem: 'latn' });
  const hour = time.formatToParts(Date.UTC(2027, 1, 3, 5)).find((item) => item.type === 'hour')?.value;
  return {
    tag,
    decimal: part('decimal') === ',' ? ',' : '.',
    group: (part('group') ?? ',').replace(/\s/, ' '),
    dateSeparator: separator,
    shortDate,
    hour: hour?.length === 2 ? 'hh' : 'h',
    booleans: BOOLEANS[new Intl.Locale(tag).language] ?? BOOLEANS.en!,
  };
}

/** Formats that files refer to by number only. Excel adapts some of them to the language of the computer. */
function builtIn(id: number, { tag, dateSeparator, shortDate, hour }: Locale): string | undefined {
  const [day, month] = /^de\b/.test(tag) ? ['d. mmm', ' '] : dateSeparator === '.' ? ['d.mmm', '.'] : ['d-mmm', '-'];
  const negative = /^en-US\b|^en$/.test(tag) ? (code: string) => `${code}_);(${code})` : (code: string) => `${code};-${code}`;
  const codes: Record<number, string> = {
    0: 'General',
    1: '0',
    2: '0.00',
    3: '#,##0',
    4: '#,##0.00',
    9: '0%',
    10: '0.00%',
    11: '0.00E+00',
    14: shortDate,
    15: `${day}${month}yy`,
    16: day,
    17: `mmm${month}yy`,
    // Only here "AM" is translated. In a format of one's own it stays English.
    18: `[$-${tag}]h:mm AM/PM`,
    19: `[$-${tag}]h:mm:ss AM/PM`,
    20: `${hour}:mm`,
    21: `${hour}:mm:ss`,
    22: `${shortDate} ${hour}:mm`,
    37: negative('#,##0'),
    38: negative('#,##0'),
    39: negative('#,##0.00'),
    40: negative('#,##0.00'),
    45: 'mm:ss',
    46: '[h]:mm:ss',
    47: 'mm:ss.0',
    48: '##0.0E+0',
    49: '@',
  };
  return codes[id];
}

/** Prepares a number format, given as its code or as the number of a built-in one. */
export function formatFor(format: string | number, locale: Locale, startsIn1904: boolean): Format {
  const code = typeof format === 'string' ? format : builtIn(format, locale);
  if (code === undefined) return { code: `built-in ${format}`, number: () => undefined, text: (value) => value };
  const sections = parseFormat(code);
  return {
    code,
    number(value) {
      const { section, minus } = sectionFor(value, sections);
      if (!section) return { text: plainNumber(value, locale), value };
      if (section.unsupported) return undefined;
      if (section.tokens.some((token) => token.type === 'date' || token.type === 'system')) return dateText(section, value, locale, startsIn1904);
      const { text, isCode, isZero } = numberText(section, value, locale);
      // Formats pad with spaces to line digits up. They are not part of the content.
      const shown = (minus && !isZero ? `-${text}` : text).replace(/\s{2,}/g, '').trim();
      // 417 displayed as "00417" is a code. The zeros would be lost in a number.
      return { text: shown, value: isCode ? shown : value };
    },
    text(value) {
      const section = sections[3] ?? sections.find(({ tokens }) => tokens.some((token) => token.type === 'text'));
      if (!section || section.unsupported) return value;
      return section.tokens.map((token) => (token.type === 'text' ? value : token.type === 'literal' ? token.text : '')).join('');
    },
  };
}

type Token =
  | { type: 'literal'; text: string }
  | { type: 'space' | 'text' | 'general' | 'point' | 'comma' | 'percent' | 'slash' }
  | { type: 'digit'; pad: string }
  | { type: 'exponent'; plus: boolean }
  /** `unit`: y, m (month), d, h, n (minute), s, f (part of a second), a (AM/PM) */
  | { type: 'date'; unit: string; length: number; elapsed: boolean }
  | { type: 'system'; what: 'date' | 'time' };

interface Section {
  tokens: Token[];
  condition?: { sign: string; limit: number };
  /** Language of the month names, if the format sets one. */
  language?: string;
  unsupported: boolean;
}

const TOKEN =
  /"([^"]*)"|\\([^])|_([^])|\*[^]|\[([hms]+)\]|\[([^\]]*)\]|(General)|(AM\/PM|A\/P)|(y+|m+|d+|h+|s+)|(E[+-])|([0#?])|([^])/giu;
const COLOR = /^(black|blue|cyan|green|magenta|red|white|yellow|color ?\d+)$/i;
const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  '<': (a, b) => a < b,
  '>': (a, b) => a > b,
  '=': (a, b) => a === b,
  '<=': (a, b) => a <= b,
  '>=': (a, b) => a >= b,
  '<>': (a, b) => a !== b,
};

function parseFormat(code: string): Section[] {
  const sections: Section[] = [{ tokens: [], unsupported: false }];
  for (const match of code.matchAll(TOKEN)) {
    const [, quoted, escaped, space, elapsed, bracket, general, half, date, exponent, digit, other] = match;
    const section = sections.at(-1)!;
    const add = (token: Token): void => void section.tokens.push(token);
    const literal = quoted ?? escaped;
    if (literal !== undefined) add({ type: 'literal', text: literal.replaceAll('\u00a0', ' ') });
    else if (space) add({ type: 'space' });
    else if (elapsed) add({ type: 'date', unit: elapsed[0]!.toLowerCase().replace('m', 'n'), length: elapsed.length, elapsed: true });
    else if (bracket !== undefined) readBracket(bracket, section);
    else if (general) add({ type: 'general' });
    else if (half) add({ type: 'date', unit: 'a', length: half.length, elapsed: false });
    else if (date) add({ type: 'date', unit: date[0]!.toLowerCase(), length: date.length, elapsed: false });
    else if (exponent) add({ type: 'exponent', plus: exponent[1] === '+' });
    else if (digit) add({ type: 'digit', pad: digit === '0' ? '0' : digit === '?' ? ' ' : '' });
    else if (other === ';') sections.push({ tokens: [], unsupported: false });
    else if (other === '@') add({ type: 'text' });
    else if (other === '.') add({ type: 'point' });
    else if (other === ',') add({ type: 'comma' });
    else if (other === '%') add({ type: 'percent' });
    else if (other === '/') add({ type: 'slash' });
    else if (other && /[a-z"]/i.test(other)) section.unsupported = true;
    else if (other) add({ type: 'literal', text: other.replace('\u00a0', ' ') });
  }
  sections.forEach(finishSection);
  return sections;
}

function readBracket(content: string, section: Section): void {
  const condition = /^([<>=]{1,2})\s*(-?[\d.]+)$/.exec(content);
  const currency = /^\$([^-]*)(?:-(.+))?$/.exec(content);
  if (condition && COMPARE[condition[1]!]) {
    section.condition = { sign: condition[1]!, limit: Number(condition[2]) };
  } else if (currency) {
    const [, symbol, language] = currency;
    if (symbol) section.tokens.push({ type: 'literal', text: symbol.replaceAll('\u00a0', ' ') });
    if (!language) return;
    if (/^(F800|x-sysdate)$/i.test(language)) section.tokens.push({ type: 'system', what: 'date' });
    else if (/^(F400|x-systime)$/i.test(language)) section.tokens.push({ type: 'system', what: 'time' });
    else section.language = /^[\da-f]{3,}$/i.test(language) ? (LANGUAGES[parseInt(language, 16) & 0xffff] ?? '') : knownLanguage(language);
    // The upper digits choose other numerals or calendars.
    if (/^[\da-f]{5,}$/i.test(language) && ![0, 1, 0x100, 0x101].includes(parseInt(language, 16) >>> 16)) section.unsupported = true;
  } else if (!COLOR.test(content)) {
    section.unsupported = true;
  }
}

/** Empty if Intl has no such language. */
function knownLanguage(tag: string): string {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(tag)[0] ?? '';
  } catch {
    return '';
  }
}

/** Tells minutes from months and finds out what is not supported. */
function finishSection(section: Section): void {
  const { tokens } = section;
  const system = tokens.find((token) => token.type === 'system');
  if (system) {
    section.tokens = [system];
    return;
  }
  const dates = tokens.filter((token) => token.type === 'date');
  dates.forEach((token, index) => {
    const before = dates[index - 1]?.unit;
    const next = dates[index + 1]?.unit;
    if (token.unit === 'm' && token.length <= 2 && (before === 'h' || next === 's')) token.unit = 'n';
  });
  const has = (type: Token['type']): boolean => tokens.some((token) => token.type === type);
  if (dates.length > 0) {
    // "ss.00": the point and zeros after the seconds.
    for (let i = 1; i < tokens.length; i++) {
      const second = tokens[i - 1]!;
      if (tokens[i]!.type !== 'point' || second.type !== 'date' || second.unit !== 's') continue;
      let length = 0;
      while (tokens[i + 1 + length]?.type === 'digit') length++;
      if (length > 0) tokens.splice(i, length + 1, { type: 'date', unit: 'f', length, elapsed: false });
    }
    const needsNames = dates.some(({ unit, length }) => unit === 'a' || ((unit === 'm' || unit === 'd') && length > 2));
    if (has('digit') || has('general') || has('exponent') || (needsNames && section.language === '')) section.unsupported = true;
  } else if (has('slash') && has('digit')) {
    section.unsupported = true; // a fraction
  }
}

function sectionFor(value: number, sections: Section[]): { section: Section | undefined; minus: boolean } {
  const numeric = sections.length > 3 ? sections.slice(0, 3) : sections.filter(({ tokens }, index) => index === 0 || !tokens.some(({ type }) => type === 'text'));
  const negative = value < 0;
  if (!numeric.some(({ condition }) => condition)) {
    if (negative && numeric.length > 1) return { section: numeric[1], minus: false };
    if (value === 0 && numeric.length > 2) return { section: numeric[2], minus: false };
    return { section: numeric[0], minus: negative };
  }
  const conditions = numeric.map(({ condition }, index) => {
    if (condition || index === 2) return condition;
    if (index === 0) return { sign: numeric.length > 2 ? '>' : '>=', limit: 0 };
    return numeric.length > 2 ? { sign: '<', limit: 0 } : undefined;
  });
  const index = conditions.findIndex((condition) => !condition || COMPARE[condition.sign]!(value, condition.limit));
  const [first] = conditions;
  // A section for negative numbers is expected to show that itself, for example with brackets.
  const condition = conditions[index];
  const forNegative = condition
    ? condition.sign === '<' && condition.limit <= 0
    : index === 1 && (first!.limit < 0 || (first!.limit === 0 && first!.sign.startsWith('>')));
  return { section: numeric[index], minus: negative && !forNegative };
}

interface Digits {
  digits: string;
  /** Where the decimal point is: 2 for 12.5, 0 for 0.5, -1 for 0.05 */
  point: number;
}

/** The decimal digits of a number. Like Excel, it uses at most 15 of them. */
function digitsOf(value: number): Digits {
  if (value === 0) return { digits: '', point: 0 };
  const [mantissa, exponent] = Math.abs(value).toExponential(14).split('e') as [string, string];
  return { digits: mantissa.replace('.', '').replace(/0+$/, ''), point: Number(exponent) + 1 };
}

/** Rounds half up in decimal, so 1.005 becomes 1.01 and not 1.00. */
function round({ digits, point }: Digits, places: number): Digits {
  const keep = point + places;
  if (keep >= digits.length) return { digits, point };
  if (keep < 0) return { digits: '', point: 0 };
  const kept = digits.slice(0, keep);
  if (digits[keep]! < '5') return { digits: kept.replace(/0+$/, ''), point: /[1-9]/.test(kept) ? point : 0 };
  const raised = String(BigInt(`1${kept}`) + 1n);
  // "1999" + 1 is "2000": one digit more than before.
  const overflow = raised[0] === '2';
  return { digits: (overflow ? `1${raised.slice(1)}` : raised.slice(1)).replace(/0+$/, ''), point: overflow ? point + 1 : point };
}

const wholeOf = ({ digits, point }: Digits): string => (point > 0 ? digits.slice(0, point).padEnd(point, '0') : '');
const fractionOf = ({ digits, point }: Digits): string => (digits ? '0'.repeat(Math.max(-point, 0)) + digits.slice(Math.max(point, 0)) : '');

/** A number without a format. Excel shortens long ones to fit the column; this keeps what its formula bar shows. */
export function plainNumber(value: number, locale: Locale): string {
  const number = digitsOf(value);
  const sign = value < 0 ? '-' : '';
  if (number.point > 20 || number.point < -8) {
    const rest = number.digits.slice(1);
    const exponent = number.point - 1;
    return `${sign}${number.digits[0]}${rest && locale.decimal + rest}E${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
  }
  const fraction = fractionOf(number);
  return `${sign}${wholeOf(number) || '0'}${fraction && locale.decimal + fraction}`;
}

function numberText({ tokens }: Section, value: number, locale: Locale): { text: string; isCode: boolean; isZero: boolean } {
  const isDigit = (index: number): boolean => tokens[index]?.type === 'digit';
  const exponentAt = tokens.findIndex(({ type }) => type === 'exponent');
  const end = exponentAt < 0 ? tokens.length : exponentAt;
  let pointAt = tokens.findIndex(({ type }, index) => type === 'point' && index < end);
  if (pointAt < 0) pointAt = end;

  const whole: number[] = [];
  let places = 0;
  let shift = 0;
  let grouped = false;
  tokens.forEach(({ type }, index) => {
    if (type === 'percent') shift += 2;
    if (type === 'digit' && index < pointAt) whole.push(index);
    if (type === 'digit' && index > pointAt && index < end) places++;
    if (type !== 'comma' || !whole.length) return;
    // A comma between digits groups them. Commas after the last digit divide by a thousand each.
    let next = index;
    while (tokens[next]?.type === 'comma') next++;
    if (isDigit(next) && index < pointAt) grouped = true;
    else shift -= 3;
  });

  let number = digitsOf(value);
  number.point += number.digits ? shift : 0;
  let exponent = 0;
  if (exponentAt >= 0 && number.digits) {
    const step = Math.max(whole.length, 1);
    const exponentFor = (point: number): number => Math.floor((point - 1) / step) * step;
    exponent = exponentFor(number.point);
    const rounded = round({ digits: number.digits, point: number.point - exponent }, places);
    // 9.99 can become 10.0
    exponent += exponentFor(rounded.point);
    number = { digits: number.digits, point: number.point - exponent };
  }
  number = round(number, places);
  const wholeDigits = wholeOf(number);
  const fraction = fractionOf(number);

  let text = '';
  let wholeText = '';
  let isCode = false;
  let wholeSeen = 0;
  let fractionSeen = 0;
  const addWhole = (position: number, pad: string): void => {
    const digit = wholeDigits[wholeDigits.length - 1 - position] ?? pad;
    wholeText += digit;
    text += digit;
    if (grouped && digit.trim() && position > 0 && position % 3 === 0) text += locale.group;
  };
  const exponentDigits = tokens.filter((_, index) => exponentAt >= 0 && index > exponentAt && isDigit(index)).length;
  tokens.forEach((token, index) => {
    if (token.type === 'literal') {
      if (wholeSeen > 0 && wholeSeen < whole.length && token.text.trim()) isCode = true;
      text += token.text;
    } else if (token.type === 'space') text += ' ';
    else if (token.type === 'percent') text += '%';
    else if (token.type === 'slash') text += '/';
    else if (token.type === 'general') text += plainNumber(Math.abs(value), locale);
    else if (token.type === 'point') {
      // ".00" has no place for the whole part, but it is displayed all the same.
      if (whole.length === 0) text += wholeDigits;
      text += locale.decimal;
    } else if (token.type === 'exponent') {
      text += `E${exponent < 0 ? '-' : token.plus ? '+' : ''}${String(Math.abs(exponent)).padStart(exponentDigits, '0')}`;
    } else if (token.type === 'digit' && index < pointAt) {
      const position = whole.length - 1 - wholeSeen;
      // The first place takes all digits that have no place of their own.
      if (wholeSeen === 0) for (let extra = wholeDigits.length - 1; extra > position; extra--) addWhole(extra, '');
      addWhole(position, exponentAt >= 0 && !number.digits ? '0' : token.pad);
      wholeSeen++;
    } else if (token.type === 'digit' && index < end) {
      text += fraction[fractionSeen++] ?? token.pad;
    }
  });
  // -0.001 displayed with two decimals is "0.00", without a minus.
  const isZero = number.digits === '' && !tokens.some(({ type }) => type === 'general');
  return { text, isCode: isCode || /^0\d/.test(wholeText.trim()), isZero };
}

const DAY = 86_400;
const pad2 = (value: number): string => String(value).padStart(2, '0');

function dateText(section: Section, serial: number, locale: Locale, startsIn1904: boolean): Shown | undefined {
  const { tokens } = section;
  const places = tokens.reduce((most, token) => (token.type === 'date' && token.unit === 'f' ? Math.max(most, token.length) : most), 0);
  const days = serial + (startsIn1904 ? 1462 : 0);
  // Excel displays these as ####.
  if (days < 0 || days >= 2_958_466) return undefined;
  const system = tokens[0]!;
  // Intl knows nothing of Excel's calendar for the first two months of 1900.
  if (system.type === 'system' && system.what === 'date' && days < 61) return undefined;
  const scale = 10 ** places;
  const total = Math.round(days * DAY * scale) / scale;
  const day = Math.floor(total / DAY);
  const time = total - day * DAY;
  const [hour, minute, second] = [Math.floor(time / 3600), Math.floor(time / 60) % 60, Math.floor(time) % 60];
  const { year, month, date } = calendarDay(day);
  const isoDate = `${year}-${pad2(month)}-${pad2(date)}`;
  const isoTime = (seconds: boolean): string => `${pad2(hour)}:${pad2(minute)}${seconds ? `:${pad2(second)}` : ''}`;

  if (system.type === 'system') {
    const options: Intl.DateTimeFormatOptions = system.what === 'date' ? { dateStyle: 'full' } : { timeStyle: 'medium' };
    const text = new Intl.DateTimeFormat(locale.tag, { ...options, timeZone: 'UTC', calendar: 'gregory', numberingSystem: 'latn' }).format(
      Date.UTC(year, month - 1, date, hour, minute, second),
    );
    return { text: text.replace(/\s/g, ' '), value: system.what === 'date' ? isoDate : isoTime(true) };
  }

  const language = section.language || locale.tag;
  const units = new Set(tokens.flatMap((token) => (token.type === 'date' ? token.unit : [])));
  const twelve = units.has('a');
  const text = tokens.map((token) => {
    if (token.type === 'literal') return token.text;
    if (token.type === 'space') return ' ';
    if (token.type === 'slash') return locale.dateSeparator;
    if (token.type === 'point') return '.';
    if (token.type === 'comma') return ',';
    if (token.type === 'percent') return '%';
    if (token.type !== 'date') return '';
    const { unit, length, elapsed } = token;
    const digits = (value: number): string => String(value).padStart(elapsed ? length : Math.min(length, 2), '0');
    if (unit === 'y') return length > 2 ? String(year) : pad2(year % 100);
    if (unit === 'm') return length > 2 ? monthName(language, month, length, units.has('d')) : digits(month);
    if (unit === 'd') return length > 2 ? dayName(language, day, length) : digits(date);
    if (unit === 'h') return digits(elapsed ? Math.floor(total / 3600) : twelve ? hour % 12 || 12 : hour);
    if (unit === 'n') return digits(elapsed ? Math.floor(total / 60) : minute);
    if (unit === 's') return digits(elapsed ? Math.floor(total) : second);
    if (unit === 'f') return locale.decimal + String(Math.round((total % 1) * scale)).padStart(places, '0').slice(0, length);
    return length > 3 ? halfDay(section.language || 'en', hour) : hour < 12 ? 'A' : 'P';
  });
  const shown = text.join('').trim();

  // The value says what the format displays, but always in the same way: 2027-01-15, 14:30 or 2027-01-15T14:30.
  const isDate = units.has('y') || units.has('m') || units.has('d');
  const isTime = units.has('h') || units.has('n') || units.has('s');
  const elapsed = tokens.some((token) => token.type === 'date' && token.elapsed);
  if (elapsed || (isDate && date === 0) || (isTime && !units.has('h'))) return { text: shown, value: shown };
  return { text: shown, value: [isDate && isoDate, isTime && isoTime(units.has('s'))].filter(Boolean).join('T') };
}

/** Excel counts from 1 January 1900 and believes that year had a 29 February. Day 0 is "0 January 1900". */
function calendarDay(day: number): { year: number; month: number; date: number } {
  if (day === 0) return { year: 1900, month: 1, date: 0 };
  if (day === 60) return { year: 1900, month: 2, date: 29 };
  const real = new Date((day - (day > 60 ? 25_569 : 25_568)) * DAY * 1000);
  return { year: real.getUTCFullYear(), month: real.getUTCMonth() + 1, date: real.getUTCDate() };
}

function name(language: string, options: Intl.DateTimeFormatOptions, time: number, type: string): string {
  const format = new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC', calendar: 'gregory', numberingSystem: 'latn' });
  return (format.formatToParts(time).find((part) => part.type === type)?.value ?? '').replace(/\s/g, ' ');
}

function monthName(language: string, month: number, length: number, withDay: boolean): string {
  const options: Intl.DateTimeFormatOptions = { month: length === 3 ? 'short' : 'long' };
  const time = Date.UTC(2024, month - 1, 1);
  // Some languages inflect the month next to a day, and some have only a number for it there, or everywhere.
  const names = [withDay && name(language, { ...options, day: 'numeric' }, time, 'month'), name(language, options, time, 'month'), name('en', options, time, 'month')];
  const text = names.find((text) => text && !/\d/.test(text)) || '';
  return length === 5 ? text.slice(0, 1) : text.replace(/\.$/, '');
}

function dayName(language: string, day: number, length: number): string {
  // 1 January 2023 was a Sunday, and so is day 1 in Excel.
  return name(language, { weekday: length === 3 ? 'short' : 'long' }, Date.UTC(2023, 0, 1 + ((day + 6) % 7)), 'weekday').replace(/\.$/, '');
}

function halfDay(language: string, hour: number): string {
  return name(language, { hour: 'numeric', hour12: true }, Date.UTC(2024, 0, 1, hour), 'dayPeriod');
}

/** Windows language numbers, as used in "[$-407]". */
const LANGUAGES: Record<number, string> = {
  0x402: 'bg', 0x404: 'zh-TW', 0x405: 'cs', 0x406: 'da', 0x407: 'de', 0x408: 'el', 0x409: 'en-US', 0x40a: 'es', 0x40b: 'fi', 0x40c: 'fr',
  0x40e: 'hu', 0x410: 'it', 0x411: 'ja', 0x412: 'ko', 0x413: 'nl', 0x414: 'nb', 0x415: 'pl', 0x416: 'pt-BR', 0x418: 'ro', 0x419: 'ru',
  0x41a: 'hr', 0x41b: 'sk', 0x41d: 'sv', 0x41f: 'tr', 0x421: 'id', 0x422: 'uk', 0x424: 'sl', 0x425: 'et', 0x426: 'lv', 0x427: 'lt',
  0x42a: 'vi', 0x804: 'zh-CN', 0x807: 'de-CH', 0x809: 'en-GB', 0x80a: 'es-MX', 0x80c: 'fr-BE', 0x813: 'nl-BE', 0x816: 'pt-PT',
  0xc07: 'de-AT', 0xc09: 'en-AU', 0xc0a: 'es', 0xc0c: 'fr-CA', 0x1009: 'en-CA', 0x100c: 'fr-CH', 0x1409: 'en-NZ', 0x1809: 'en-IE', 0x4009: 'en-IN',
};

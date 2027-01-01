export type Attributes = Record<string, string | undefined>;

export interface XmlHandler {
  open(name: string, attributes: Attributes): void;
  close?(name: string): void;
  text?(text: string): void;
}

const TAG_END = /[^"'>]*(?:"[^"]*"[^"'>]*|'[^']*'[^"'>]*)*>/y;

/** Walks through XML without building a document. It needs no DOM, so it also works in workers. Prefixes are dropped. */
export function scanXml(xml: string, handler: XmlHandler): void {
  let at = 0;
  let depth = 0;
  for (;;) {
    const start = xml.indexOf('<', at);
    if (start < 0) {
      if (depth !== 0) throw new Error('Unfinished element');
      return;
    }
    if (start > at) handler.text?.(decode(xml.slice(at, start)));
    if (xml.startsWith('<!--', start)) {
      at = after(xml, '-->', start);
    } else if (xml.startsWith('<![CDATA[', start)) {
      at = after(xml, ']]>', start);
      handler.text?.(xml.slice(start + 9, at - 3));
    } else {
      TAG_END.lastIndex = start + 1;
      if (!TAG_END.test(xml)) throw new Error('Unfinished tag');
      at = TAG_END.lastIndex;
      const first = xml[start + 1];
      if (first === '?' || first === '!') continue;
      if (first === '/') {
        depth--;
        handler.close?.(withoutPrefix(xml.slice(start + 2, at - 1).trim()));
        continue;
      }
      const empty = xml[at - 2] === '/';
      const tag = xml.slice(start + 1, empty ? at - 2 : at - 1);
      const space = tag.search(/\s/);
      const name = withoutPrefix(space < 0 ? tag : tag.slice(0, space));
      handler.open(name, space < 0 ? {} : attributesOf(tag.slice(space)));
      if (empty) handler.close?.(name);
      else depth++;
    }
  }
}

function after(xml: string, end: string, from: number): number {
  const index = xml.indexOf(end, from);
  if (index < 0) throw new Error('Unfinished section');
  return index + end.length;
}

function attributesOf(source: string): Attributes {
  const attributes: Attributes = {};
  let at = 0;
  for (;;) {
    const equals = source.indexOf('=', at);
    if (equals < 0) return attributes;
    let open = equals + 1;
    while (source.charCodeAt(open) <= 32) open++;
    const quote = source[open];
    const close = quote === '"' || quote === "'" ? source.indexOf(quote, open + 1) : -1;
    if (close < 0) throw new Error('Attribute without quotes');
    attributes[withoutPrefix(source.slice(at, equals).trim())] = decode(source.slice(open + 1, close));
    at = close + 1;
  }
}

function withoutPrefix(name: string): string {
  return name.slice(name.indexOf(':') + 1);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex?: string, code?: string, name?: string) =>
    name ? (ENTITIES[name] ?? whole) : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(code)),
  );
}

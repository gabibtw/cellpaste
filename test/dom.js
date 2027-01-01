// A browser-like page for Node. Import it before the library is used.
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body></body>');
for (const name of ['window', 'document', 'DOMParser', 'Element', 'Event', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement']) {
  globalThis[name] = name === 'window' ? window : window[name];
}

/** Excel's clipboard HTML around the given rows. */
export const excel = (rows, { css = '', decimal = '.' } = {}) => `<html xmlns:v="urn:schemas-microsoft-com:vml"
xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:x="urn:schemas-microsoft-com:office:excel"
xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=ProgId content=Excel.Sheet>
<meta name=Generator content="Microsoft Excel 15">
<style>
<!--table
	{mso-displayed-decimal-separator:"\\${decimal}";
	mso-displayed-thousand-separator:"\\${decimal === '.' ? ',' : '.'}";}
td
	{padding-top:1px;
	mso-number-format:General;
	text-align:general;
	white-space:nowrap;}
${css}
-->
</style>
</head>
<body link="#0563C1" vlink="#954F72">
<table border=0 cellpadding=0 cellspacing=0 width=64 style='border-collapse:collapse;width:48pt'>
<!--StartFragment-->
 <col width=64 style='width:48pt'>
${rows}
<!--EndFragment-->
</table>
</body>
</html>
`;

/** Google Sheets' clipboard HTML around the given rows. */
export const sheets = (rows) =>
  `<meta charset='utf-8'><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #ccc;}br {mso-data-placement:same-cell;}--></style><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" data-sheets-root="1"><colgroup><col width="100"/></colgroup><tbody>${rows}</tbody></table>`;

export const attribute = (value) => JSON.stringify(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;');

/** LibreOffice's clipboard HTML around the given rows. */
export const libre = (rows) => `<!DOCTYPE html><html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"/><title></title>
<meta name="generator" content="LibreOffice 24.8 (Windows)"/><style type="text/css">body,table,td { font-family:"Calibri"; }</style></head>
<body><table cellspacing="0" border="0"><colgroup width="85"></colgroup>
${rows}
</table></body></html>`;

export function pasteEvent(html, text = '') {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  event.clipboardData = { getData: (type) => (type === 'text/html' ? html : text) };
  return event;
}

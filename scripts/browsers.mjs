// Tries the library and the demo in real browsers: npm run test:browsers -- chromium firefox webkit
// WebKit is the engine of Safari. "chrome" and "msedge" use the browser that is installed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as playwright from 'playwright';
import { readFile } from '../dist/file.js';

const PORT = '4184';
const path = (name) => fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url));
const fixture = (name) => [...readFileSync(path(name))];
const cells = (rows) => rows.flat().filter(Boolean);

/** Files that every browser has to read exactly as Node.js does. */
const files = [
  ...['tr-TR', 'de-DE', 'en-US', 'fr-FR', 'ja-JP'].map((locale) => [fixture('excel-tr.xlsx'), { locale }]),
  [fixture('excel-tr.xlsx'), { locale: 'tr-TR', includeHidden: true, fillMerged: true }],
  ...['excel-tr.csv', 'excel-tr-utf8.csv', 'excel-tr-unicode.txt'].map((name) => [fixture(name), { locale: 'tr-TR', decimal: ',' }]),
  ...['windows-1250', 'windows-1251', 'windows-1252', 'windows-1253', 'windows-1254', 'windows-1255', 'windows-1256', 'windows-1257', 'windows-1258', 'windows-874'].map(
    (encoding) => [Array.from({ length: 96 }, (_, i) => [0x3b, 0xa0 + i]).flat(), { encoding }],
  ),
  [[0x93, 0x73, 0x8e, 0x73, 0x3b, 0x31], { locale: 'ja-JP' }],
  [[0xb3, 0xc7, 0xca, 0xd0, 0x3b, 0x31], { locale: 'zh-CN' }],
];
const expected = JSON.parse(JSON.stringify(await Promise.all(files.map(([bytes, options]) => readFile(Uint8Array.from(bytes), options)))));

const checks = {
  async 'files are read as in Node.js'(page) {
    const actual = await page.evaluate(async (files) => {
      const { readFile } = await import('/dist/file.js');
      return Promise.all(files.map(([bytes, options]) => readFile(new File([Uint8Array.from(bytes)], ''), options)));
    }, files);
    files.forEach(([, options], i) => assert.deepEqual(actual[i], expected[i], `file ${i} ${JSON.stringify(options)}`));
  },
  async 'a large CSV file is read quickly'(page) {
    const { rows, time } = await page.evaluate(async () => {
      const { readFile } = await import('/dist/file.js');
      const file = new Blob(Array.from({ length: 100_000 }, (_, i) => `${i};"Ürün ""${i}""";1.234,5;15.01.2027\r\n`));
      const start = performance.now();
      return { rows: (await readFile(file)).rows.length, time: performance.now() - start };
    });
    assert.equal(rows, 100_000);
    assert.ok(time < 5000, `${Math.round(time)} ms`);
  },
  async 'the demo opens files'(page) {
    for (const [name, about] of [['excel-tr.csv', 'WINDOWS-1254'], ['excel-tr-utf8.csv', 'UTF-8'], ['excel-tr.xlsx', 'Excel']]) {
      await page.setInputFiles('#file', path(name));
      await page.waitForFunction((text) => document.querySelector('#about').textContent.includes(text), about);
      const { rows } = await readFile(readFileSync(path(name)), { locale: 'tr-TR' });
      assert.deepEqual(cells([await page.locator('#result td').evaluateAll((all) => all.map((td) => td.textContent))]), cells(rows), name);
    }
    await page.setInputFiles('#file', { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a\x01\0') });
    await page.waitForFunction(() => !document.querySelector('#result').hasChildNodes());
    assert.match(await page.textContent('#about'), /CSV/);
  },
  async 'a copied table comes back unchanged'(page) {
    await page.click('#copy');
    await page.waitForFunction(() => document.querySelector('#copied').textContent);
    await page.click('#zone');
    await page.keyboard.press('ControlOrMeta+V');
    await page.waitForSelector('#result td');
    const pasted = await page.locator('#result td').evaluateAll((all) => all.map((td) => td.textContent));
    for (const text of ['01234', '9007199254740993', '3-4', '=1+1', 'a   b', 'birinci\nikinci']) assert.ok(pasted.includes(text), `${text} is missing in ${JSON.stringify(pasted)}`);
  },
  async 'copied rows fill the form'(page) {
    await page.click('#rows');
    await page.click('#fields input');
    await page.keyboard.press('ControlOrMeta+V');
    await page.waitForFunction(() => document.querySelector('#filled').textContent && document.querySelector('#fields input').value);
    const row = await page.locator('#fields tbody tr').first().locator('input, select').evaluateAll((all) => all.map((field) => (field.type === 'checkbox' ? field.checked : field.value)));
    assert.ok(row[0].startsWith('0') && Number(row[1]) && row[2], JSON.stringify(row));
  },
};

const server = spawn(process.execPath, [fileURLToPath(new URL('serve.mjs', import.meta.url))], { env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'inherit'] });
await once(server.stdout, 'data');
let failed = 0;
try {
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox', 'webkit']) {
    const browser = await (playwright[name] ? playwright[name].launch() : playwright.chromium.launch({ channel: name }));
    console.log(`${name} ${browser.version()}`);
    for (const [title, check] of Object.entries(checks)) {
      const page = await browser.newPage({ locale: 'tr-TR' });
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error));
      try {
        await page.goto(`http://localhost:${PORT}/demo/`);
        await check(page);
        assert.deepEqual(errors, []);
        console.log(`  ok: ${title}`);
      } catch (error) {
        failed++;
        console.log(`  FAILED: ${title}\n${error.stack}\n${errors.join('\n')}`);
      }
      await page.close();
    }
    await browser.close();
  }
} finally {
  server.kill();
}
process.exitCode = failed ? 1 : 0;

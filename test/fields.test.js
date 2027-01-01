import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { excel, pasteEvent } from './dom.js';
import { pasteIntoFields } from '../dist/index.js';

const ROW = `<tr><td><input name=code></td><td><input type=number step=any></td><td><select><option value="">-</option><option value=kg>Kilogram</option></select></td><td><input type=checkbox></td></tr>`;
let form;
const fields = () => [...form.querySelectorAll('input, select, textarea')];
const contents = () => fields().map((field) => (field.type === 'checkbox' ? field.checked : field.value));
const paste = (field, html, text) => {
  const event = pasteEvent(html, text);
  field.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  document.body.innerHTML = `<form><table>${ROW}${ROW}</table></form>`;
  form = document.querySelector('form');
});

test('cells go to the fields from the focused one on', () => {
  let result;
  pasteIntoFields(form, { onFill: (r) => (result = r) });
  const html = excel(" <tr><td class=x>007</td><td align=right>1.234,50</td><td>kilogram</td><td align=center>TRUE</td></tr><tr><td>b</td><td align=right>2</td><td>kg</td><td align=right>0</td></tr>", { decimal: ',' });
  assert.equal(paste(fields()[0], html), true);
  assert.deepEqual(contents(), ['007', '1234.5', 'kg', true, 'b', '2', 'kg', false]);
  assert.equal(result.filled, 8);
  assert.deepEqual(result.skipped, []);
});

test('nothing is lost silently', () => {
  let result;
  fields()[4].readOnly = true;
  pasteIntoFields(form, { onFill: (r) => (result = r) });
  paste(fields()[2], '', 'kg\tTRUE\textra\nlb\tmaybe\n\nx');
  assert.deepEqual(result.skipped, [
    { row: 0, column: 2, text: 'extra', reason: 'no-field' },
    { row: 1, column: 0, text: 'lb', reason: 'invalid' },
    { row: 1, column: 1, text: 'maybe', reason: 'invalid' },
    { row: 3, column: 0, text: 'x', reason: 'no-field' },
  ]);
  paste(fields()[0], '', 'a\t1\nb\t1,5');
  assert.deepEqual(result.skipped, [{ row: 1, column: 0, text: 'b', reason: 'locked' }, { row: 1, column: 1, text: '1,5', reason: 'invalid' }]);
  assert.equal(fields()[5].value, '');
});

test('a refused value leaves the field as it was', () => {
  document.body.innerHTML = '<table><tr><td><input type=date value=2027-01-15></td><td><input maxlength=3 value=old></td></tr></table>';
  form = document.querySelector('table');
  let result;
  pasteIntoFields(form, { onFill: (r) => (result = r) });
  paste(fields()[0], '', '15 Jan\tlonger');
  assert.deepEqual(contents(), ['2027-01-15', 'old']);
  assert.equal(result.skipped.length, 2);
  paste(fields()[0], '', '2028-02-03\tnew');
  assert.deepEqual(contents(), ['2028-02-03', 'new']);
});

test('a number field does not accept a shortened number', () => {
  let result;
  pasteIntoFields(form, { onFill: (r) => (result = r) });
  paste(fields()[1], excel(' <tr><td align=right>1.23E+11</td></tr>'));
  assert.equal(fields()[1].value, '');
  assert.equal(result.skipped[0].reason, 'invalid');
});

test('ordinary pasting is left to the browser', () => {
  pasteIntoFields(form);
  assert.equal(paste(fields()[0], '', 'one value'), false);
  assert.equal(paste(fields()[0], excel(' <tr><td>one</td></tr>')), false);
  // but not where the browser would turn 1.234,50 into 1.2345
  assert.equal(paste(fields()[1], excel(' <tr><td align=right>1.234,50</td></tr>', { decimal: ',' })), true);
  assert.equal(fields()[1].value, '1234.5');

  document.body.innerHTML = '<table><tr><td><textarea></textarea></td></tr><tr><td><textarea></textarea></td></tr></table>';
  form = document.querySelector('table');
  pasteIntoFields(form);
  assert.equal(paste(fields()[0], '', 'a paragraph\nof text'), false);
  assert.equal(paste(fields()[0], excel(' <tr><td>a</td></tr><tr><td>b</td></tr>')), true);
  assert.deepEqual(contents(), ['a', 'b']);
});

test('rows can be added, and stop when none appear', () => {
  const body = form.querySelector('tbody');
  const stop = pasteIntoFields(form, { addRow: () => body.insertAdjacentHTML('beforeend', ROW) });
  paste(fields()[4], '', 'a\t1\nb\t2\nc\t3');
  assert.deepEqual(contents().filter((_, i) => i % 4 === 0), ['', 'a', 'b', 'c']);
  stop();
  assert.equal(paste(fields()[0], '', 'a\tb'), false);

  let calls = 0;
  pasteIntoFields(form, { addRow: () => calls++ });
  paste(fields()[0], '', Array(50).fill('x\ty').join('\n'));
  assert.equal(calls, 1);
});

test('frameworks see the change', () => {
  const events = [];
  for (const type of ['input', 'change', 'click']) form.addEventListener(type, (event) => events.push(`${event.target.type}:${type}`));
  // React shadows the value property like this
  Object.defineProperty(fields()[0], 'value', { configurable: true, get: () => '', set: () => assert.fail('used the shadowed setter') });
  pasteIntoFields(form);
  paste(fields()[0], '', 'a\t5\tkg\t1');
  for (const expected of ['number:input', 'number:change', 'select-one:change', 'checkbox:click', 'checkbox:change']) assert.ok(events.includes(expected), expected);
});

test('other row elements', () => {
  document.body.innerHTML = '<div id=g><div class=r><input><input></div><div class=r><input><input></div></div>';
  form = document.querySelector('#g');
  pasteIntoFields(form, { row: '.r' });
  paste(fields()[1], '', 'a\nb');
  assert.deepEqual(contents(), ['', 'a', '', 'b']);
});

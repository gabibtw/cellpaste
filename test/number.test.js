import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNumber } from '../dist/index.js';

const all = (decimal, cases) => {
  for (const [text, expected] of cases) assert.equal(parseNumber(text, decimal), expected, text);
};

test('numbers with a decimal point', () =>
  all('.', [
    ['1234.5', 1234.5], ['1,234.50', 1234.5], ["1'234.50", 1234.5], ['1 234', 1234], ['12,34,567.8', 1234567.8], ['.5', 0.5], ['-3', -3], ['−3', -3],
    ['+3', 3], ['(1,234)', -1234], ['$1,234.50', 1234.5], ['-$5', -5], ['$ (5)', -5], ['5 €', 5], ['12.5%', 0.125], ['% 7', 0.07], ['1.5E+05', 150000], ['0', 0], ['-0', 0], ['0.07', 0.07],
  ]));

test('numbers with a decimal comma', () =>
  all(',', [['1.234,50', 1234.5], ['1.234', 1234], ['1 234,5', 1234.5], ['1\u202f234,5', 1234.5], ['₺1.234,50', 1234.5], ['%12,5', 0.125], ['0,5', 0.5]]));

test('everything else is not a number', () => {
  for (const decimal of ['.', ',']) {
    for (const text of ['', ' ', '-', '%', '007', '15.01.2027', '1/15/2027', '12:30', '5 kg', '1-2', '12 34', '1,23,4', '5$3', '+90 532 000 00 00', '1234567890123456', 'NaN', 'Infinity', '0x10', '1e']) {
      assert.equal(parseNumber(text, decimal), undefined, `${text} (${decimal})`);
    }
  }
});

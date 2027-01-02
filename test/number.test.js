import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDecimal, parseNumber, readCells } from '../dist/index.js';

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

test('one clear number in a column settles the decimal separator', () => {
  for (const proof of ['1.234,56', '12,5', '0,125', ',5', '1.234.567', '-7,25', '(1.234,5)', '₺1.234,50', '%12,5', '1,23E+11']) {
    assert.equal(findDecimal(['Price', '1.234', '', proof, '12']), ',', proof);
  }
  for (const proof of ['1,234.56', '12.5', '0.125', '.5', '1,234,567', '12,34,567', '-7.25', '$1,234.50', '12.5%', '1.23E+11']) {
    assert.equal(findDecimal(['Price', '1,234', '', proof, '12']), '.', proof);
  }
});

test('the place of the clear number does not matter', () => {
  assert.equal(findDecimal(['12,5', '1.234', '2.500']), ',');
  assert.equal(findDecimal(['1.234', '2.500', '12,5']), ',');
  assert.equal(findDecimal(new Set(['1.234', '12,5'])), ',');
});

test('without proof there is no decimal separator', () => {
  for (const cells of [[], [''], ['1.234'], ['1,234', '5,678'], ['1.234', '1,234'], ['12', '1 234', "1'234"], ['Price', 'none'], ['15.01.2027', '12:30', '007', '5 kg', '1-2']]) {
    assert.equal(findDecimal(cells), undefined, cells.join(' | '));
  }
});

test('cells that contradict each other prove nothing', () => {
  assert.equal(findDecimal(['12,5', '12.5']), undefined);
  assert.equal(findDecimal(['12.5', '12,5', '7,25', '8,75']), undefined);
  assert.equal(findDecimal(['1.234,56', '1,234.56', '1.234,56']), undefined);
});

test('a column of plain text becomes numbers', () => {
  const { rows, decimal } = readCells({ text: 'Code\tPrice\r\n00417\t1.234\r\n00418\t12,50\r\n' });
  assert.equal(decimal, undefined);
  const prices = rows.slice(1).map((row) => row[1]);
  assert.deepEqual(prices.map((price) => parseNumber(price, findDecimal(prices))), [1234, 12.5]);
});

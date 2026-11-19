// WHIT-256 — the shared money-input helpers. parseAmount is the strict decimal gate every
// form/sheet now routes through (reject blanks / exponents / signs / trailing garbage a paste
// slips past the decimal-pad keyboard); numText seeds an input from a stored number.
import { describe, it, expect } from '@jest/globals';
import { parseAmount, parseShorthandAmount, numText, cleanAmount } from '../numutil';

describe('parseAmount', () => {
  it('accepts clean decimals (incl. leading-dot and surrounding whitespace)', () => {
    expect(parseAmount('0')).toBe(0);
    expect(parseAmount('2500')).toBe(2500);
    expect(parseAmount('0.5')).toBe(0.5);
    expect(parseAmount('.5')).toBe(0.5);
    expect(parseAmount('  12.34  ')).toBeCloseTo(12.34, 10);
  });

  it('rejects blanks, signs, exponents, and trailing garbage as NaN', () => {
    for (const bad of ['', '   ', '80abc', '1e3', '-5', '+5', '.', '1.2.3', 'abc']) {
      expect(Number.isNaN(parseAmount(bad))).toBe(true);
    }
  });
});

// ABU-129: a checkpoint amount accepts "k" shorthand, commas and a leading "$".
describe('parseShorthandAmount', () => {
  it.each([
    ['150k', 150000],
    ['150K', 150000],
    ['1.5k', 1500],
    ['1.1k', 1100],
    ['150000', 150000],
    ['150,000', 150000],
    ['$150k', 150000],
    [' 200 ', 200],
    ['.5k', 500],
    ['0.25k', 250],
    ['1 k', 1000],
    ['1.2345', 1.23],
  ])('%s -> %d', (text, expected) => {
    expect(parseShorthandAmount(text)).toBe(expected);
  });

  it.each(['', 'abc', 'k', '1.2.3k', '-5k', '150kk', '1e3', '5m', '$$5k', '5k$'])('%s -> NaN', (text) => {
    expect(Number.isNaN(parseShorthandAmount(text))).toBe(true);
  });
});

describe('numText', () => {
  it('null / undefined seed as empty string', () => {
    expect(numText(null)).toBe('');
    expect(numText(undefined)).toBe('');
  });

  it('0 seeds as "0", not empty', () => {
    expect(numText(0)).toBe('0');
  });
});

// ABU-86: the money boxes keep digits and ONE decimal point, so the text shown is what's saved.
describe('cleanAmount', () => {
  it.each([
    ['1.2.3', '1.23'],
    ['5.5.5', '5.55'],
    ['abc12', '12'],
    ['12', '12'],
    ['', ''],
  ])('%p → %p', (input, expected) => {
    expect(cleanAmount(input)).toBe(expected);
  });
});

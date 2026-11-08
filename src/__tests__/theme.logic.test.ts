import { describe, it, expect } from '@jest/globals';
import { C, tint } from '../theme';

describe('tint', () => {
  it.each(Object.entries(C))('gives a valid colour for theme colour %s', (_name, value) => {
    expect(tint(value, 0.5)).toMatch(/^rgba\(\d+,\d+,\d+,0\.5\)$/);
  });

  it.each([
    ['#7FD49B', 0.16, 'rgba(127,212,155,0.16)'],
    [C.neutralWash, 0.5, 'rgba(255,255,255,0.5)'],
  ])('tint(%s, %s) gives %s', (colour, alpha, expected) => {
    expect(tint(colour, alpha)).toBe(expected);
  });
});

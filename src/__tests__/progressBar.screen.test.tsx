// ABU-144 — the shared progress Bar tells screen readers how far along it is (0-100, clamped, whole numbers).
import { it, expect } from '@jest/globals';
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { Bar } from '../components/ui';

const markers = [{ pct: 0.5, reached: true }, { pct: 1, reached: false }];

it.each([
  { name: 'plain bar rounds the percentage', element: <Bar pct={42.4} color="#000" />, now: 42 },
  { name: 'plain bar caps an overshoot at 100', element: <Bar pct={130} color="#000" />, now: 100 },
  { name: 'plain bar floors a negative at 0', element: <Bar pct={-5} color="#000" />, now: 0 },
  { name: 'bar with checkpoint markers', element: <Bar pct={67.6} color="#000" markers={markers} />, now: 68 },
])('Bar reports its progress to screen readers: $name', async ({ element, now }) => {
  await render(element);

  expect(screen.getByRole('progressbar').props.accessibilityValue).toEqual({ min: 0, max: 100, now });
});

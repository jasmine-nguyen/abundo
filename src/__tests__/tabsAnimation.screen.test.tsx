// WHIT-184 GAP — the tab-switch transition must be a cross-fade normally and OFF under
// reduce-motion. The value is trapped in the (tabs)/_layout screenOptions, so we mock
// expo-router's Tabs to capture screenOptions and flip the mocked useReduceMotion. This is
// the ONLY automated guard that the reduce-motion flag actually reaches the native tab
// animation prop (the applyVisibility test covers the scroll tween; this covers the tab cut).
import { it, expect, jest, beforeEach } from '@jest/globals';
import React from 'react';
import { render } from '@testing-library/react-native';

let mockReduceMotion = false;
jest.mock('../motion/useReduceMotion', () => ({ useReduceMotion: () => mockReduceMotion }));

jest.mock('expo-router', () => require('./support/tabsMock').tabsRouterMockModule());
import { capturedTabs, resetCapturedTabs } from './support/tabsMock';

import TabsLayout from '../../app/(tabs)/_layout';

beforeEach(resetCapturedTabs);

it('disables the tab-switch animation when reduce-motion is ON', async () => {
  mockReduceMotion = true;
  await render(<TabsLayout />);
  expect(capturedTabs()?.animation).toBe('none');
});

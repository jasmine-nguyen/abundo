// Blank-tab regression guard: the tab navigator MUST keep inactive screens attached
// (detachInactiveScreens={false}). With the cross-fade tab animation on, the default
// detach-inactive behaviour races the fade and can leave the newly-focused scene attached
// but stuck at opacity 0 — the whole Transactions page shows blank while the tab bar stays
// fine, clearing only after a few more tab switches (react-navigation issue #12755). This
// asserts the prop reaches <Tabs>, so a revert that drops it (and re-opens the blank) fails
// here. Sits alongside tabsAnimation.screen.test.tsx, which guards the animation prop; that
// value is deliberately left ON — the fix keeps the fade, it just stops the detach race.
import { it, expect, jest, beforeEach } from '@jest/globals';
import React from 'react';
import { render } from '@testing-library/react-native';

let mockReduceMotion = false;
jest.mock('../motion/useReduceMotion', () => ({ useReduceMotion: () => mockReduceMotion }));

jest.mock('expo-router', () => require('./support/tabsMock').tabsRouterMockModule());
import { capturedTabs, resetCapturedTabs } from './support/tabsMock';

import TabsLayout from '../../app/(tabs)/_layout';

beforeEach(resetCapturedTabs);

it('keeps inactive tab screens attached so the fade never leaves a blank scene', async () => {
  mockReduceMotion = false;
  await render(<TabsLayout />);
  expect(capturedTabs()?.detachInactiveScreens).toBe(false);
});

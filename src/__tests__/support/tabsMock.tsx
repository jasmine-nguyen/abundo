// An expo-router stand-in whose <Tabs> records the props the tab layout passes it, for
// jest.mock('expo-router', () => require('./support/tabsMock').tabsRouterMockModule()).
import React from 'react';
import { routerMockModule } from './routerMock';

type CapturedTabs = { animation?: string; detachInactiveScreens?: boolean };
let captured: CapturedTabs | undefined;

export const capturedTabs = () => captured;
export const resetCapturedTabs = () => { captured = undefined; };

export function tabsRouterMockModule() {
  const Tabs = ({ screenOptions, detachInactiveScreens, children }: {
    screenOptions?: { animation?: string };
    detachInactiveScreens?: boolean;
    children: React.ReactNode;
  }) => {
    captured = { animation: screenOptions?.animation, detachInactiveScreens };
    return <>{children}</>;
  };
  Tabs.Screen = () => null;
  return { ...routerMockModule(), Tabs };
}

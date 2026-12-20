// ABU-138: the Home Screen / Lock Screen widget. The 'widget' directive compiles the component for
// the widget extension, so its body may use only its props and the imported views: every string
// and colour arrives in WidgetProps (built in widgetSummary.ts). Loaded lazily by useWidgetSync.
import { HStack, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, lineLimit, minimumScaleFactor, tint } from '@expo/ui/swift-ui/modifiers';
import { createWidget } from 'expo-widgets';
import type { WidgetEnvironment } from 'expo-widgets';
import { signedOutWidgetProps } from './widgetProps';
import type { WidgetProps } from './widgetProps';

const BudgetWidget = (props: WidgetProps, env: WidgetEnvironment) => {
  'widget';
  const { colors } = props;
  let message = '';
  if (props.state === 'signedOut') message = 'Sign in to Abundo';
  if (props.state === 'stale') message = 'Open Abundo to update';
  if (props.state === 'empty') message = 'Add a budget in Abundo';

  if (env.widgetFamily === 'accessoryInline') {
    if (message) return <Text>{message}</Text>;
    return <Text>{`${props.left} ${props.leftLabel}`}</Text>;
  }

  const background = containerBackground(colors.bg, 'widget');
  if (message) {
    return (
      <VStack modifiers={[background]}>
        <Text modifiers={[font({ textStyle: 'headline' }), foregroundStyle(colors.text)]}>{message}</Text>
      </VStack>
    );
  }

  const leftColor = props.over ? colors.bad : colors.good;
  const days = props.daysToPayday === 1 ? '1 day to payday' : `${props.daysToPayday} days to payday`;

  if (env.widgetFamily === 'systemMedium') {
    return (
      <VStack alignment="leading" spacing={6} modifiers={[background]}>
        <HStack>
          <Text modifiers={[font({ textStyle: 'headline', weight: 'bold' }), foregroundStyle(leftColor)]}>
            {`${props.left} ${props.leftLabel}`}
          </Text>
          <Spacer />
          <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle(colors.dim)]}>{days}</Text>
        </HStack>
        {props.budgets.map((budget) => (
          <VStack key={budget.name} alignment="leading" spacing={2}>
            <HStack>
              <Text modifiers={[font({ textStyle: 'caption', weight: 'semibold' }), foregroundStyle(colors.text), lineLimit(1)]}>
                {budget.name}
              </Text>
              <Spacer />
              <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle(budget.over ? colors.bad : colors.dim)]}>
                {budget.over ? `${budget.spent} · ${budget.left} over` : `${budget.spent} · ${budget.left} left`}
              </Text>
            </HStack>
            <ProgressView value={budget.pct / 100} modifiers={[tint(budget.over ? colors.bad : colors.accent)]} />
          </VStack>
        ))}
      </VStack>
    );
  }

  return (
    <VStack alignment="leading" spacing={4} modifiers={[background]}>
      <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle(colors.dim)]}>{props.leftLabel === 'over' ? 'Over budget' : 'Left to spend'}</Text>
      <Text modifiers={[font({ size: 34, weight: 'bold' }), foregroundStyle(leftColor), lineLimit(1), minimumScaleFactor(0.5)]}>
        {props.left}
      </Text>
      <Spacer />
      <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle(colors.text)]}>{days}</Text>
    </VStack>
  );
};

export default createWidget('BudgetWidget', BudgetWidget, signedOutWidgetProps());

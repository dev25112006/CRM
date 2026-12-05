import { describe, expect, it } from 'vitest';
import { crmNavigation, navigationForModules } from './crm-navigation';

describe('navigationForModules', () => {
  it('shows Tasks without requiring Activities', () => {
    const navigation = navigationForModules(crmNavigation, ['tasks']);

    expect(navigation.some(({ href }) => href === '/tasks')).toBe(true);
    expect(navigation.some(({ href }) => href === '/activities')).toBe(false);
  });

  it('does not expose Tasks to workspaces that only enable Activities', () => {
    const navigation = navigationForModules(crmNavigation, ['activities']);

    expect(navigation.some(({ href }) => href === '/activities')).toBe(true);
    expect(navigation.some(({ href }) => href === '/tasks')).toBe(false);
  });
});

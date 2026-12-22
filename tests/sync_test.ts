import { expect, test } from 'bun:test';
import { parseStack } from '../src/config.ts';
import type { PaneState } from '../src/state.ts';
import { planSync } from '../src/sync.ts';

/** A running pane, as the state layer reports it. */
const up = (tab: string, pane = 0, stack = 'demo'): PaneState => ({
  key: `${stack}.${tab}.${pane}`,
  stack,
  tab,
  pane,
  dir: '/tmp',
  cmd: 'shell',
  supervisor: 1,
  pid: null,
  supervised: false,
  shell: false,
  started: '2026-08-06T00:00:00.000Z',
});

const stack = parseStack(
  'demo',
  `[[tab]]
name = "api"
  [[tab.split]]
  direction = "right"

[[tab]]
name = "web"

[[tab]]
name = "logs"
`,
);

const names = (tabs: { name: string }[]) => tabs.map((t) => t.name);

test('only tabs with nothing running are opened, in file order', () => {
  const plan = planSync(stack, [up('api'), up('api', 1)]);
  expect(names(plan.missing)).toEqual(['web', 'logs']);
  expect(plan.partial).toEqual([]);
  expect(plan.removed).toEqual([]);
});

test('a stack that is fully up needs nothing', () => {
  const plan = planSync(stack, [up('api'), up('api', 1), up('web'), up('logs')]);
  expect(plan).toEqual({ missing: [], partial: [], removed: [] });
});

test('a stack that is not up at all is opened whole', () => {
  expect(names(planSync(stack, []).missing)).toEqual(['api', 'web', 'logs']);
});

test('a tab with any pane alive is not opened a second time', () => {
  // The main pane has ended but its split is still working.
  const plan = planSync(stack, [up('api', 1), up('web'), up('logs')]);
  expect(plan.missing).toEqual([]);
  expect(plan.partial).toEqual([{ name: 'api', down: 1 }]);
});

test('a split added to an open tab is reported, not opened', () => {
  const plan = planSync(stack, [up('api'), up('web'), up('logs')]);
  expect(plan.missing).toEqual([]);
  expect(plan.partial).toEqual([{ name: 'api', down: 1 }]);
});

test('a tab dropped from the file is reported once, however many panes it has', () => {
  const plan = planSync(stack, [up('api'), up('api', 1), up('web'), up('logs'), up('old'), up('old', 1)]);
  expect(plan.missing).toEqual([]);
  expect(plan.removed).toEqual(['old']);
});

test("another stack's tab of the same name does not count", () => {
  const plan = planSync(stack, [up('web', 0, 'other'), up('extra', 0, 'other')]);
  expect(names(plan.missing)).toEqual(['api', 'web', 'logs']);
  expect(plan.removed).toEqual([]);
});

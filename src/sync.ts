import { type Stack, type Tab, tabPanes } from './config.ts';
import type { PaneState } from './state.ts';

export interface SyncPlan {
  /** Tabs in the file with nothing running: these get opened. */
  missing: Tab[];
  /** Open tabs that are short of some of their panes. */
  partial: { name: string; down: number }[];
  /** Names of tabs still running that the file no longer mentions. */
  removed: string[];
}

/**
 * Compare a stack file with the panes that are actually running.
 *
 * A tab counts as open while any of its panes is alive, not just its main one.
 * Opening it again because one pane ended would start second copies of the
 * rest.
 */
export function planSync(stack: Stack, state: PaneState[]): SyncPlan {
  const live = new Map<string, Set<number>>();
  for (const s of state) {
    if (s.stack !== stack.name) continue;
    const panes = live.get(s.tab) ?? new Set<number>();
    live.set(s.tab, panes.add(s.pane));
  }

  const missing: Tab[] = [];
  const partial: SyncPlan['partial'] = [];

  for (const tab of stack.tabs) {
    const up = live.get(tab.name);
    if (!up) {
      missing.push(tab);
      continue;
    }
    const down = [0, ...tabPanes(tab).map((p) => p.index)].filter((n) => !up.has(n)).length;
    if (down > 0) partial.push({ name: tab.name, down });
  }

  const named = new Set(stack.tabs.map((t) => t.name));
  return { missing, partial, removed: [...live.keys()].filter((name) => !named.has(name)) };
}

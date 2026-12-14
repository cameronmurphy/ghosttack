import { afterAll, expect, test } from 'bun:test';
import { readdirSync, rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Point the state layer at a scratch directory before importing it.
const DIR = await mkdtemp(join(tmpdir(), 'ghosttack-state-'));
process.env.GHOSTTACK_STATE_DIR = DIR;

const { clearState, paneKey, readState, writeState } = await import('../src/state.ts');

const pane = (
  key: string,
  supervisor: number,
  over: Partial<{
    pid: number | null;
    supervised: boolean;
    shell: boolean;
  }> = {},
) => ({
  key,
  stack: 'demo',
  tab: key,
  pane: 0,
  dir: '/tmp',
  cmd: 'shell',
  supervisor,
  pid: null,
  supervised: false,
  shell: false,
  started: '2026-08-06T00:00:00.000Z',
  ...over,
});

/** A pid that is certainly not running. */
const DEAD = 2 ** 22 - 1;

test('paneKey is stable and unique per pane', () => {
  expect(paneKey('demo', 'api', 0)).toEqual('demo.api.0');
  expect(paneKey('demo', 'api', 1)).toEqual('demo.api.1');
});

test('a pane with a live supervisor reads back as up', async () => {
  await writeState(pane('live', process.pid));
  const state = await readState();
  expect(state.map((s) => s.key)).toEqual(['live']);
  await clearState('live');
});

test('a pane at a shell is still live', async () => {
  // The old behaviour keyed liveness off a running command, so a shell pane
  // reported as down even though the pane was plainly there.
  await writeState(pane('shell', process.pid, { pid: null, shell: true }));
  const state = await readState();
  expect(state.length).toEqual(1);
  expect(state[0].shell).toEqual(true);
  await clearState('shell');
});

test('records from dead supervisors are pruned from disk', async () => {
  await writeState(pane('ghost', DEAD));
  await writeState(pane('alive', process.pid));

  expect((await readState()).map((s) => s.key)).toEqual(['alive']);

  // The stale record is gone, not merely filtered out of the result.
  const left = readdirSync(DIR).sort();
  expect(left).toEqual(['alive.json']);
  await clearState('alive');
});

test('corrupt records are discarded rather than crashing the read', async () => {
  await writeFile(`${DIR}/broken.json`, '{not json');
  await writeState(pane('ok', process.pid));

  expect((await readState()).map((s) => s.key)).toEqual(['ok']);
  expect(readdirSync(DIR)).toEqual(['ok.json']);
  await clearState('ok');
});

test('reading an empty state directory yields nothing', async () => {
  expect(await readState()).toEqual([]);
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

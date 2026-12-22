import { afterAll, expect, test } from 'bun:test';
import { readdirSync, rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Point the state layer at a scratch directory before importing it.
const DIR = await mkdtemp(join(tmpdir(), 'ghosttack-state-'));
process.env.GHOSTTACK_STATE_DIR = DIR;

const { clearState, paneKey, parseEtime, readState, writeState } = await import('../src/state.ts');

const pane = (
  key: string,
  supervisor: number,
  over: Partial<{
    pid: number | null;
    supervised: boolean;
    shell: boolean;
    started: string;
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
  // Written now, as a supervisor that is running would have.
  started: new Date().toISOString(),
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

test('a pid reused by a newer process does not keep a pane alive', async () => {
  // This test process is alive, but it started long after the record was
  // written. That is what a reboot does to a leftover record.
  await writeState(pane('reused', process.pid, { started: '2020-01-01T00:00:00.000Z' }));
  await writeState(pane('alive', process.pid));

  expect((await readState()).map((s) => s.key)).toEqual(['alive']);
  expect(readdirSync(DIR)).toEqual(['alive.json']);
  await clearState('alive');
});

test('ps elapsed times parse in every shape ps prints', () => {
  expect(parseEtime('00:07')).toEqual(7);
  expect(parseEtime('12:34')).toEqual(12 * 60 + 34);
  expect(parseEtime('01:02:03')).toEqual(3600 + 2 * 60 + 3);
  expect(parseEtime('3-04:05:06')).toEqual(3 * 86400 + 4 * 3600 + 5 * 60 + 6);
  expect(parseEtime('  1:00 ')).toEqual(60);
  expect(parseEtime('')).toEqual(null);
  expect(parseEtime('soon')).toEqual(null);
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

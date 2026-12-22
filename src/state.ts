import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { HOME } from './paths.ts';

/** Overridable so tests can use a scratch directory. */
const STATE_DIR = process.env.GHOSTTACK_STATE_DIR ?? `${HOME}/.local/state/ghosttack`;

export interface PaneState {
  key: string;
  stack: string;
  tab: string;
  pane: number;
  dir: string;
  /** The configured command, or "shell" for a pane that has no command. */
  cmd: string;
  /** ghosttack's own pid. This is what makes the pane alive. */
  supervisor: number;
  /** The current child: the command, or the shell that replaced it. */
  pid: number | null;
  /** Whether the command is relaunched if it dies. */
  supervised: boolean;
  /** True once the pane has fallen back to an interactive shell. */
  shell: boolean;
  started: string;
}

/** What a caller supplies; the rest is filled in as the pane runs. */
export type PaneIdentity = Pick<PaneState, 'key' | 'stack' | 'tab' | 'pane' | 'dir' | 'cmd'>;

export const paneKey = (stack: string, tab: string, pane: number): string => `${stack}.${tab}.${pane}`;

/**
 * Encoded, because a pane key carries user-chosen names: a tab called
 * "daily stuff" or "api/v2" must not become a space or a subdirectory on disk.
 */
const stateFile = (key: string) => `${STATE_DIR}/${encodeURIComponent(key)}.json`;

export async function writeState(s: PaneState) {
  await mkdir(STATE_DIR, { recursive: true });
  await writeFile(stateFile(s.key), JSON.stringify(s, null, 2));
}

export async function clearState(key: string) {
  try {
    await rm(stateFile(key));
  } catch {
    // Already gone.
  }
}

/** Parse ps's elapsed time, [[dd-]hh:]mm:ss, into seconds. */
export function parseEtime(s: string): number | null {
  const m = s.trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  if (!m) return null;
  const [, d, h, min, sec] = m;
  return ((Number(d ?? 0) * 24 + Number(h ?? 0)) * 60 + Number(min)) * 60 + Number(sec);
}

/** macOS never hands out a pid above this. */
const PID_MAX = 99_999;

/** When each running pid started, in epoch ms, from one ps call. */
function startTimes(candidates: unknown[]): Map<number, number> {
  const out = new Map<number, number>();
  // ps rejects the whole call over one pid it can't parse, which would make
  // every pane look dead, so a corrupt record must not reach it.
  const pids = candidates.filter(
    (p): p is number => Number.isInteger(p) && (p as number) > 0 && (p as number) <= PID_MAX,
  );
  if (pids.length === 0) return out;

  const now = Date.now();
  // ps exits non-zero when some pids are gone, but still lists the rest.
  const ps = Bun.spawnSync(['/bin/ps', '-o', 'pid=,etime=', '-p', pids.join(',')], { stderr: 'ignore' });
  for (const line of ps.stdout.toString().split('\n')) {
    const [pid, etime] = line.trim().split(/\s+/);
    const secs = etime ? parseEtime(etime) : null;
    if (secs !== null) out.set(Number(pid), now - secs * 1000);
  }
  return out;
}

/** ps reports whole seconds, so allow for the rounding. */
const SLACK_MS = 2000;

/**
 * Is this record's supervisor still the process that wrote it?
 *
 * A pid that exists proves little: pids get reused, after a reboot most of all,
 * and a stranger holding one would make a long-dead pane look alive, which
 * stops the stack from opening it again. The supervisor wrote the record after
 * it started, so a process that started later is someone else.
 */
const isCurrent = (pane: PaneState, started: Map<number, number>): boolean => {
  const at = started.get(pane.supervisor);
  return at !== undefined && at <= Date.parse(pane.started) + SLACK_MS;
};

/**
 * Every pane ghosttack is currently running.
 *
 * A pane is alive for as long as its supervisor is, which includes panes
 * sitting at a shell — not just ones mid-command. Records whose supervisor has
 * gone are pruned, so a crashed or force-quit pane doesn't linger as a ghost.
 *
 * We track our own children rather than matching on process name. Name
 * matching is unreliable — two builds of the same program can report
 * themselves differently, so `pgrep -x foo` silently misses some — and it
 * would happily signal processes ghosttack never started.
 */
export async function readState(): Promise<PaneState[]> {
  const panes: { path: string; pane: PaneState }[] = [];
  const stale: string[] = [];

  try {
    for (const name of await readdir(STATE_DIR)) {
      if (!name.endsWith('.json')) continue;
      const path = `${STATE_DIR}/${name}`;
      try {
        panes.push({ path, pane: JSON.parse(await readFile(path, 'utf8')) });
      } catch {
        stale.push(path); // corrupt or half-written
      }
    }
  } catch {
    return []; // no state directory yet
  }

  const started = startTimes([...new Set(panes.map((p) => p.pane.supervisor))]);
  const alive: PaneState[] = [];
  for (const { path, pane } of panes) {
    if (isCurrent(pane, started)) alive.push(pane);
    else stale.push(path);
  }

  await Promise.all(stale.map((p) => rm(p).catch(() => {})));
  return alive.sort((a, b) => a.key.localeCompare(b.key));
}

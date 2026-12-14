import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = process.env.HOME as string;
const { DEFAULT_STACK, stackDir, stackExists, stackPath } = await import('../src/paths.ts');

const setEnv = (k: string, v: string | null) => {
  if (v === null) delete process.env[k];
  else process.env[k] = v;
};

const withEnv = async (env: Record<string, string | null>, fn: () => unknown) => {
  const prior = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k] ?? null]));
  for (const [k, v] of Object.entries(env)) {
    setEnv(k, v);
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      setEnv(k, v);
    }
  }
};

test('stacks live under ~/.config by default', async () => {
  await withEnv({ GHOSTTACK_CONFIG_DIR: null, XDG_CONFIG_HOME: null }, () => {
    expect(stackDir()).toEqual(join(HOME, '.config', 'ghosttack'));
    expect(stackPath('webapp')).toEqual(join(HOME, '.config', 'ghosttack', 'webapp.toml'));
  });
});

test('XDG_CONFIG_HOME is honoured', async () => {
  await withEnv({ GHOSTTACK_CONFIG_DIR: null, XDG_CONFIG_HOME: '/xdg' }, () => {
    expect(stackDir()).toEqual(join('/xdg', 'ghosttack'));
  });
});

test('GHOSTTACK_CONFIG_DIR wins over XDG', async () => {
  await withEnv({ GHOSTTACK_CONFIG_DIR: '/explicit', XDG_CONFIG_HOME: '/xdg' }, () => {
    expect(stackDir()).toEqual('/explicit');
  });
});

test('the default stack is detected only when its file exists', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ghosttack-cfg-'));
  await withEnv({ GHOSTTACK_CONFIG_DIR: dir }, async () => {
    expect(await stackExists(DEFAULT_STACK)).toEqual(false);
    await writeFile(stackPath(DEFAULT_STACK), `[[tab]]\nname="a"\n`);
    expect(await stackExists(DEFAULT_STACK)).toEqual(true);
    // A directory of the right name is not a stack.
    await mkdir(stackPath('adir'));
    expect(await stackExists('adir')).toEqual(false);
  });
  await rm(dir, { recursive: true });
});

import { expect, test } from 'bun:test';
import { paneCount, parseStack, resumeCommand, supervises, tabCommand, tabPanes, tabTitle } from '../src/config.ts';
import { GhosttackError } from '../src/errors.ts';

const HOME = process.env.HOME as string;

test('parses tabs and splits', () => {
  const stack = parseStack(
    'demo',
    `
dir = "~/Source"

[[tab]]
name = "api"

  [[tab.split]]
  direction = "right"
  command   = "bin/dev"

  [[tab.split]]
  direction = "down"
  of        = 1
  command   = "tail -f log/dev.log"

[[tab]]
name = "scratch"
`,
  );

  expect(stack.tabs.length).toEqual(2);
  expect(stack.tabs[0].split.length).toEqual(2);
  expect(paneCount(stack)).toEqual(4);
});

test('dir precedence is split, then tab, then stack', () => {
  const stack = parseStack(
    'demo',
    `
dir = "~/stack"

[[tab]]
name = "inherits"

[[tab]]
name = "own"
dir  = "~/tab"

  [[tab.split]]
  direction = "right"

  [[tab.split]]
  direction = "left"
  dir       = "~/split"
`,
  );

  expect(stack.tabs[0].dir).toEqual(`${HOME}/stack`);
  expect(stack.tabs[1].dir).toEqual(`${HOME}/tab`);
  // A split with no dir of its own follows its tab, not the stack.
  expect(stack.tabs[1].split[0].dir).toEqual(`${HOME}/tab`);
  expect(stack.tabs[1].split[1].dir).toEqual(`${HOME}/split`);
});

test('unnamed tabs get positional names', () => {
  const stack = parseStack('demo', `[[tab]]\n\n[[tab]]\n`);
  expect(stack.tabs.map((t) => t.name)).toEqual(['tab1', 'tab2']);
});

test('a bare ~ expands to the home directory', () => {
  const stack = parseStack('demo', `dir = "~"\n[[tab]]\nname = "a"\n`);
  expect(stack.tabs[0].dir).toEqual(HOME);
});

test('rejects a stack with no tabs', () => {
  expect(() => parseStack('demo', `dir = "~"`)).toThrow(GhosttackError);
  expect(() => parseStack('demo', `dir = "~"`)).toThrow('no [[tab]]');
});

test('rejects duplicate tab names', () => {
  expect(() => parseStack('demo', `[[tab]]\nname="a"\n\n[[tab]]\nname="a"\n`)).toThrow(GhosttackError);
  expect(() => parseStack('demo', `[[tab]]\nname="a"\n\n[[tab]]\nname="a"\n`)).toThrow('duplicate tab name');
});

test('rejects an unknown split direction', () => {
  expect(() => parseStack('demo', `[[tab]]\nname="a"\n  [[tab.split]]\n  direction = "sideways"\n`)).toThrow(
    GhosttackError,
  );
  expect(() => parseStack('demo', `[[tab]]\nname="a"\n  [[tab.split]]\n  direction = "sideways"\n`)).toThrow(
    'direction must be one of',
  );
});

test('rejects invalid TOML with the stack name attached', () => {
  const parse = () => parseStack('webapp', `[[tab]\nname=`);
  expect(parse).toThrow(GhosttackError);
  expect(parse).toThrow('webapp.toml');
});

test('icon prefixes the tab title', () => {
  const stack = parseStack('demo', `[[tab]]\nname="api"\nicon="🔵"\n\n[[tab]]\nname="bare"\n`);
  expect(tabTitle(stack.tabs[0])).toEqual('🔵 api');
  // No icon means the title is just the name — no stray leading space.
  expect(tabTitle(stack.tabs[1])).toEqual('bare');
});

test('keep is readable per tab and per split', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "a"
keep = false
  [[tab.split]]
  direction = "right"
  keep = false
  [[tab.split]]
  direction = "left"
`,
  );
  expect(stack.tabs[0].keep).toEqual(false);
  expect(stack.tabs[0].split[0].keep).toEqual(false);
  // Unset stays undefined so the command layer can pick the default.
  expect(stack.tabs[0].split[1].keep).toEqual(undefined);
});

test('a tab with no command runs a shell', () => {
  const stack = parseStack('demo', `[[tab]]\nname="plain"\n`);
  expect(tabCommand(stack.tabs[0])).toEqual(null);
});

test('resume decides whether a pane comes back', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "same"
command = "bin/dev"
resume = true

[[tab]]
name = "different"
command = "new-session"
resume = "resume-session"

[[tab]]
name = "off"
command = "bin/dev"
resume = false

[[tab]]
name = "unset"
command = "bin/dev"
`,
  );
  const [same, different, off, unset] = stack.tabs;

  expect(supervises(same.resume)).toEqual(true);
  expect(supervises(different.resume)).toEqual(true);
  expect(supervises(off.resume)).toEqual(false);
  expect(supervises(unset.resume)).toEqual(false);

  // `resume = true` means "come back", not "come back differently" — the pane
  // layer reuses the original command, so there's nothing to override with.
  expect(resumeCommand(same.resume)).toEqual(undefined);
  expect(resumeCommand(different.resume)).toEqual('resume-session');
  expect(resumeCommand(off.resume)).toEqual(undefined);
  expect(resumeCommand(unset.resume)).toEqual(undefined);
});

test('resume works per split as well as per tab', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "a"
  [[tab.split]]
  direction = "right"
  command = "bin/dev"
  resume = true
  [[tab.split]]
  direction = "down"
  command = "tail -f log"
`,
  );
  expect(supervises(stack.tabs[0].split[0].resume)).toEqual(true);
  expect(supervises(stack.tabs[0].split[1].resume)).toEqual(false);
});

test('rejects a resume that is neither a boolean nor a command', () => {
  expect(() => parseStack('demo', `[[tab]]\nname="a"\nresume=3\n`)).toThrow(GhosttackError);
  expect(() => parseStack('demo', `[[tab]]\nname="a"\nresume=3\n`)).toThrow(
    'resume must be true, false, or a command string',
  );
  // An empty string would silently mean "come back with nothing".
  expect(() => parseStack('demo', `[[tab]]\nname="a"\nresume="  "\n`)).toThrow(GhosttackError);
  expect(() => parseStack('demo', `[[tab]]\nname="a"\nresume="  "\n`)).toThrow(
    'resume must be true, false, or a command string',
  );
});

test('nesting decides which pane a split divides', () => {
  const nested = parseStack(
    'demo',
    `[[tab]]
name = "a"
  [[tab.split]]
  direction = "right"
    [[tab.split.split]]
    direction = "down"
`,
  );
  const flat = parseStack(
    'demo',
    `[[tab]]
name = "a"
  [[tab.split]]
  direction = "right"
  [[tab.split]]
  direction = "down"
`,
  );

  // Identical directions, different shapes: nested splits the pane above it,
  // flat splits the tab's main pane.
  expect(tabPanes(nested.tabs[0]).map((p) => [p.index, p.parent])).toEqual([
    [1, 0],
    [2, 1],
  ]);
  expect(tabPanes(flat.tabs[0]).map((p) => [p.index, p.parent])).toEqual([
    [1, 0],
    [2, 0],
  ]);
});

test('panes are numbered depth-first, parents before children', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "a"
  [[tab.split]]
  direction = "right"
    [[tab.split.split]]
    direction = "down"
      [[tab.split.split.split]]
      direction = "right"
  [[tab.split]]
  direction = "left"
`,
  );

  const panes = tabPanes(stack.tabs[0]);
  expect(panes.map((p) => p.index)).toEqual([1, 2, 3, 4]);
  expect(panes.map((p) => p.parent)).toEqual([0, 1, 2, 0]);
  expect(panes.map((p) => p.depth)).toEqual([0, 1, 2, 0]);

  // Every pane's parent is built before it — nothing splits a pane that
  // doesn't exist yet.
  for (const p of panes) expect(p.parent < p.index).toBe(true);
});

test('splits inherit dir down the nesting', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "a"
dir = "/tab"
  [[tab.split]]
  direction = "right"
  dir = "/outer"
    [[tab.split.split]]
    direction = "down"
`,
  );
  const [outer, inner] = tabPanes(stack.tabs[0]);
  expect(outer.split.dir).toEqual('/outer');
  // The inner split follows its parent split, not the tab.
  expect(inner.split.dir).toEqual('/outer');
});

test('paneCount counts the whole tree', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "a"
  [[tab.split]]
  direction = "right"
    [[tab.split.split]]
    direction = "down"

[[tab]]
name = "b"
`,
  );
  // tab a: main + 2 splits, tab b: main only
  expect(paneCount(stack)).toEqual(4);
});

test('close is read off the stack', () => {
  expect(parseStack('demo', `close = true\n[[tab]]\nname = "a"\n`).close).toEqual(true);
  expect(parseStack('demo', `close = false\n[[tab]]\nname = "a"\n`).close).toEqual(false);
  // Absent stays undefined so a flag can tell "unset" from "explicitly off".
  expect(parseStack('demo', `[[tab]]\nname = "a"\n`).close).toEqual(undefined);
});

test('close has to be a boolean', () => {
  expect(() => parseStack('demo', `close = "yes"\n[[tab]]\nname = "a"\n`)).toThrow(Error);
  expect(() => parseStack('demo', `close = "yes"\n[[tab]]\nname = "a"\n`)).toThrow('close must be true or false');
});

test('stay is read off the stack', () => {
  expect(parseStack('demo', `stay = false\n[[tab]]\nname = "a"\n`).stay).toEqual(false);
  expect(parseStack('demo', `stay = true\n[[tab]]\nname = "a"\n`).stay).toEqual(true);
  // Undefined rather than true: the default lives in up.ts, and the file only
  // gets a say when it explicitly turns staying off.
  expect(parseStack('demo', `[[tab]]\nname = "a"\n`).stay).toEqual(undefined);
});

test('stay has to be a boolean', () => {
  expect(() => parseStack('demo', `stay = "yes"\n[[tab]]\nname = "a"\n`)).toThrow(Error);
  expect(() => parseStack('demo', `stay = "yes"\n[[tab]]\nname = "a"\n`)).toThrow('stay must be true or false');
});

test('close and stay are not exclusive', () => {
  // Together they mean "select the launching tab, then close it", which is how
  // the selection ends up beside where you were instead of at the far end.
  const stack = parseStack('demo', `close = true\nstay = true\n[[tab]]\nname = "a"\n`);
  expect(stack.close).toEqual(true);
  expect(stack.stay).toEqual(true);
});

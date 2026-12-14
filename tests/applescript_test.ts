import { expect, test } from 'bun:test';
import { buildAppleScript } from '../src/applescript.ts';
import { paneCount, parseStack } from '../src/config.ts';

const SELF = '/opt/ghosttack';

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

test('every pane gets its own surface configuration', () => {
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

  const script = buildAppleScript(SELF, stack);
  expect(paneCount(stack)).toEqual(4);
  expect(count(script, 'new surface configuration')).toEqual(4);
  // Panes stay open when their command exits, so a crash stays readable.
  expect(count(script, 'set wait after command of cfg to true')).toEqual(4);
});

test('splits target the pane named by `of`', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "a"
  [[tab.split]]
  direction = "right"
    [[tab.split.split]]
    direction = "down"
`,
  );

  const script = buildAppleScript(SELF, stack);
  // Split 1 hangs off the main pane; split 2 nests inside split 1.
  expect(script).toContain('set t0p1 to split t0p0 direction right');
  expect(script).toContain('set t0p2 to split t0p1 direction down');
});

test('the first tab reuses a front window, later tabs do not', () => {
  const stack = parseStack('demo', `[[tab]]\nname="a"\n\n[[tab]]\nname="b"\n`);
  const script = buildAppleScript(SELF, stack);

  expect(count(script, 'if hadWindow then')).toEqual(1);
  expect(count(script, 'new window with configuration cfg')).toEqual(1);
  // Two tabs: one conditional, one unconditional.
  expect(count(script, 'new tab in win with configuration cfg')).toEqual(2);
});

test('panes are pointed back at ghosttack itself', () => {
  const stack = parseStack('demo', `[[tab]]\nname="api"\n  [[tab.split]]\n  direction="right"\n`);
  const script = buildAppleScript(SELF, stack);

  expect(script).toContain(`'${SELF}' run 'demo' 'api'`);
  expect(script).toContain(`'${SELF}' pane 'demo' 'api' 1`);
});

test('quotes and backslashes in paths are escaped', () => {
  const stack = parseStack(
    'demo',
    String.raw`[[tab]]
name = "a"
dir = '/tmp/we"ird\path'
command = 'echo "hi"'
`,
  );

  const script = buildAppleScript(SELF, stack);
  expect(script).toContain(String.raw`/tmp/we\"ird\\path`);
  // No bare double quote survives inside the directory literal.
  expect(!script.includes(`"/tmp/we"ird`)).toBe(true);
});

test('working directories reach Ghostty per pane', () => {
  const stack = parseStack(
    'demo',
    `dir = "/a"

[[tab]]
name = "t"
dir = "/b"
  [[tab.split]]
  direction = "right"
  dir = "/c"
`,
  );

  const script = buildAppleScript(SELF, stack);
  expect(script).toContain(`set initial working directory of cfg to "/b"`);
  expect(script).toContain(`set initial working directory of cfg to "/c"`);
});

test('tab titles are set through Ghostty, not an escape sequence', () => {
  const stack = parseStack('demo', `[[tab]]\nname="api"\ncolor="blue"\n\n[[tab]]\nname="plain"\n`);
  const script = buildAppleScript(SELF, stack);

  // A shell that retitles on every prompt would clobber an OSC 0 title, so the
  // tab-level override is what has to be emitted.
  expect(script).toContain(`perform action "set_tab_title:🔵 api" on t0p0`);
  expect(script).toContain(`perform action "set_tab_title:plain" on t1p0`);
  expect(count(script, 'set_tab_title')).toEqual(2);
});

test("a quote in a tab name can't break out of the action string", () => {
  const stack = parseStack('demo', `[[tab]]\nname = 'we"ird'\n`);
  const script = buildAppleScript(SELF, stack);
  expect(script).toContain(String.raw`set_tab_title:we\"ird`);
});

test('names with spaces survive the shell', () => {
  const stack = parseStack(
    'my stack',
    `[[tab]]
name = "daily stuff"
  [[tab.split]]
  direction = "right"
`,
  );
  const script = buildAppleScript('/opt/my tools/ghosttack', stack);

  // Ghostty runs the command through bash -c, so every argument that can
  // contain a space has to arrive as one word.
  expect(script).toContain(`'/opt/my tools/ghosttack' run 'my stack' 'daily stuff'`);
  expect(script).toContain(`'/opt/my tools/ghosttack' pane 'my stack' 'daily stuff' 1`);
});

test("a quote in a name can't break out of the shell command", () => {
  const stack = parseStack('demo', `[[tab]]\nname = "it's fine"\n`);
  const script = buildAppleScript(SELF, stack);
  // Closed, escaped, reopened — the classic single-quote dance.
  expect(script).toContain(`'it'\\\\''s fine'`);
});

test("a tab name can't inject a second shell command", () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a; touch /tmp/pwned"\n`);
  const script = buildAppleScript(SELF, stack);
  expect(script).toContain(`'a; touch /tmp/pwned'`);
  // The semicolon stays inside the quotes rather than ending the command.
  expect(!script.includes(`ghosttack run demo a; touch`)).toBe(true);
});

test('--close captures the launching tab before any new ones exist', () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a"\n`);
  const script = buildAppleScript(SELF, stack, { closeOrigin: true });

  // Captured before the first `new tab`, or it would grab a tab we just built.
  const captured = script.indexOf('set originTab to selected tab of front window');
  const built = script.indexOf('new tab in win');
  expect(captured !== -1).toBe(true);
  expect(captured < built, 'origin tab must be captured before tabs are created').toBe(true);

  // Closed last, so a failure part way leaves the tab alive to read the error.
  expect(script).toContain('close tab originTab');
  expect(script.indexOf('close tab originTab') > script.lastIndexOf('perform action')).toBe(true);
});

test('closing selects the launching tab first, so the selection lands beside it', () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a"\n`);
  const script = buildAppleScript(SELF, stack, { closeOrigin: true, selectOrigin: true });

  // Order is the whole point: closing the selected tab hands the selection to
  // the tab next to it, where closing an unselected one leaves it on the stack.
  const selected = script.indexOf('select tab originTab');
  const closed = script.indexOf('close tab originTab');
  expect(selected !== -1 && closed !== -1).toBe(true);
  expect(selected < closed, 'the launching tab must be selected before it is closed').toBe(true);
});

test('--no-stay with --close leaves the selection on the stack', () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a"\n`);
  const script = buildAppleScript(SELF, stack, { closeOrigin: true, selectOrigin: false });
  expect(script).toContain('close tab originTab');
  expect(!script.includes('select tab')).toBe(true);
});

test('without --close nothing is closed', () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a"\n`);
  const script = buildAppleScript(SELF, stack);
  expect(!script.includes('close tab')).toBe(true);
  expect(!script.includes('originTab')).toBe(true);
});

test('--close survives a first run with no window open', () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a"\n`);
  const script = buildAppleScript(SELF, stack, { closeOrigin: true });
  // No window means no launching tab, so the close is guarded rather than
  // reaching for a tab that was never there.
  expect(script).toContain('set originTab to missing value');
  expect(script).toContain('if hadWindow then set originTab to');
});

test('staying puts the selection back on the launching tab', () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a"\n[[tab]]\nname = "b"\n`);
  const script = buildAppleScript(SELF, stack, { selectOrigin: true });

  // Same capture as a close: before anything new exists, and guarded on there
  // having been a window to take it from.
  const captured = script.indexOf('set originTab to selected tab of front window');
  expect(captured !== -1 && captured < script.indexOf('new tab in win')).toBe(true);
  expect(script).toContain('if hadWindow then set originTab to');

  // Last, after every tab has selected itself on the way in.
  expect(script).toContain('select tab originTab');
  expect(script.indexOf('select tab originTab') > script.lastIndexOf('new tab in win')).toBe(true);
  expect(!script.includes('close tab')).toBe(true);
});

test('--no-stay leaves the selection wherever the build finished', () => {
  const stack = parseStack('demo', `[[tab]]\nname = "a"\n`);
  const script = buildAppleScript(SELF, stack, { selectOrigin: false });
  expect(!script.includes('select tab')).toBe(true);
  expect(!script.includes('originTab')).toBe(true);
});

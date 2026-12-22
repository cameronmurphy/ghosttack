import { isatty } from 'node:tty';
import { buildAppleScript } from '../applescript.ts';
import { loadStack, paneCount } from '../config.ts';
import { fail } from '../errors.ts';
import { selfPath } from '../paths.ts';
import { readState } from '../state.ts';
import { planSync } from '../sync.ts';

/** Flags `ghosttack <stack>` accepts. */
const FLAGS = ['--dry-run', '--close', '--no-close', '--stay', '--no-stay', '--duplicate'];

/**
 * Can this run act on the tab it was launched from?
 *
 * The launching tab is found as the selected tab of the front window, which
 * only holds for someone typing into that tab. TERM_PROGRAM can't tell the
 * difference on its own — every child process inherits it — so a script or an
 * agent running inside Ghostty would pass and act on whichever tab the user
 * happened to be looking at. A terminal on stdin is what separates the two.
 */
function originBlocker(): string | null {
  if (process.env.TERM_PROGRAM !== 'ghostty') {
    return 'not running under Ghostty, so there is no tab of ours';
  }
  if (!isatty(0)) {
    return "no interactive terminal, so the launching tab can't be identified";
  }
  return null;
}

export async function cmdUp(name: string, argv: string[]) {
  const unknown = argv.find((a) => a.startsWith('-') && !FLAGS.includes(a));
  if (unknown) fail(`unknown option "${unknown}".`);

  const dryRun = argv.includes('--dry-run');
  const asked = argv.includes('--close');
  const refused = argv.includes('--no-close');
  const askedStay = argv.includes('--stay');
  const refusedStay = argv.includes('--no-stay');
  const duplicate = argv.includes('--duplicate');

  if (asked && refused) fail('--close and --no-close contradict each other.');
  if (askedStay && refusedStay) fail('--stay and --no-stay contradict each other.');

  const stack = await loadStack(name);

  // Open only what isn't running, so running a stack again after editing it
  // opens the tabs that were added and leaves the rest alone. With nothing
  // running, that is the whole stack.
  let tabs = stack.tabs;
  let running = false;
  if (!duplicate) {
    const { missing, partial, removed } = planSync(stack, await readState());
    for (const { name: tab, down } of partial) {
      console.error(`ghosttack: "${tab}" is open with ${down} pane(s) not running — reopen the tab to bring them up.`);
    }
    for (const tab of removed) {
      console.error(`ghosttack: "${tab}" is open but no longer in ${name}.toml — leaving it alone.`);
    }
    if (missing.length === 0) {
      console.error(`ghosttack: ${name} is already up. --duplicate builds another copy.`);
      return;
    }
    tabs = missing;
    running = missing.length < stack.tabs.length || removed.length > 0;
  }
  const build = { ...stack, tabs };

  // A flag decides this run; the stack file decides every run that doesn't say.
  //
  // The file's close = true is for starting a stack: it clears away the tab
  // that launched it, as at login. Topping up a stack that's already running
  // is usually done from a tab you're working in, so only a flag closes that.
  let closeOrigin = refused ? false : asked || (stack.close === true && !running);

  // On unless something says otherwise. Every `new tab` selects itself, so
  // building a stack drags the selection off whatever you were doing; putting
  // it back is what someone running this from a tab they're working in wants.
  // It composes with closing rather than competing with it — see the script.
  let selectOrigin = refusedStay ? false : askedStay || stack.stay !== false;

  if ((closeOrigin || selectOrigin) && !dryRun) {
    const blocker = originBlocker();
    if (blocker) {
      // Asking outright and being unable to is an error worth stopping for.
      // Inheriting it is not: the stack is still worth building. A close is
      // loud enough to explain skipping; leaving the selection where it landed
      // is visible on its own, so it goes quietly.
      if (asked) fail(`--close: ${blocker}.`);
      if (askedStay) fail(`--stay: ${blocker}.`);
      if (closeOrigin) console.error(`ghosttack: not closing this tab — ${blocker}.`);
      closeOrigin = false;
      selectOrigin = false;
    }
  }

  const script = buildAppleScript(selfPath(), build, { closeOrigin, selectOrigin });

  if (dryRun) {
    console.log(script);
    return;
  }

  const osascript = Bun.spawn(['osascript', '-e', script], {
    stdin: 'inherit',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [code, stderr] = await Promise.all([osascript.exited, new Response(osascript.stderr).text()]);

  if (code !== 0) {
    fail(
      `osascript failed: ${stderr.trim()}\n\n` +
        `If this is a permissions error, macOS needs to allow this terminal\n` +
        `to control Ghostty: System Settings > Privacy & Security > Automation.`,
    );
  }

  if (tabs.length === stack.tabs.length) {
    console.log(`ghosttack: ${name} — ${tabs.length} tab(s), ${paneCount(build)} pane(s).`);
  } else {
    console.log(
      `ghosttack: ${name} — opened ${tabs.map((t) => t.name).join(', ')} (${tabs.length} of ${stack.tabs.length} tabs).`,
    );
  }
}

import { expect, test } from 'bun:test';
import { COLOR_NAMES, colorEmoji } from '../src/colors.ts';
import { GhosttackError } from '../src/errors.ts';
import { parseStack, tabTitle } from '../src/config.ts';

test('every palette name resolves to a glyph', () => {
  for (const name of COLOR_NAMES) {
    const emoji = colorEmoji(name, 'test');
    expect(emoji.length > 0, `${name} produced nothing`).toBe(true);
    expect(emoji !== 'undefined', `${name} produced undefined`).toBe(true);
  }
});

test('names are case and whitespace insensitive', () => {
  expect(colorEmoji('BLUE', 'test')).toEqual(colorEmoji('blue', 'test'));
  expect(colorEmoji('  Blue  ', 'test')).toEqual(colorEmoji('blue', 'test'));
});

test('a colour with no glyph is rejected, and lists the valid names', () => {
  for (const bad of ['pink', 'teal', 'chartreuse', 'rebeccapurple']) {
    const reject = () => colorEmoji(bad, `tab "x"`);
    expect(reject).toThrow(GhosttackError);
    expect(reject).toThrow('color must be');
    // The message has to be actionable, not just a refusal.
    expect(reject, 'should list valid names').toThrow('blue');
  }
});

test('inherited Object properties are not colours', () => {
  // `in` would accept every one of these and yield an undefined glyph.
  for (const bad of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    expect(() => colorEmoji(bad, 'test')).toThrow(GhosttackError);
    expect(() => colorEmoji(bad, 'test')).toThrow('color must be');
  }
});

test('hex picks the nearest swatch', () => {
  expect(colorEmoji('#3b82f6', 'test')).toEqual('🔵');
  expect(colorEmoji('#ff0000', 'test')).toEqual('🔴');
  expect(colorEmoji('#000000', 'test')).toEqual('⚫');
  expect(colorEmoji('#ffffff', 'test')).toEqual('⚪');
});

test('a bad colour fails when the stack loads, not at launch', () => {
  expect(() => parseStack('demo', `[[tab]]\nname="a"\ncolor="pink"\n`)).toThrow(GhosttackError);
  expect(() => parseStack('demo', `[[tab]]\nname="a"\ncolor="pink"\n`)).toThrow(`tab "a": color must be`);
});

test('color becomes the tab glyph, and icon overrides it', () => {
  const stack = parseStack(
    'demo',
    `[[tab]]
name = "named"
color = "blue"

[[tab]]
name = "overridden"
color = "blue"
icon = "🚀"

[[tab]]
name = "plain"
`,
  );

  expect(tabTitle(stack.tabs[0])).toEqual('🔵 named');
  expect(tabTitle(stack.tabs[1])).toEqual('🚀 overridden');
  expect(tabTitle(stack.tabs[2])).toEqual('plain');
});

test('tint must be hex, and is rejected per tab and per split', () => {
  expect(() => parseStack('demo', `[[tab]]\nname="a"\ntint="blue"\n`)).toThrow(GhosttackError);
  expect(() => parseStack('demo', `[[tab]]\nname="a"\ntint="blue"\n`)).toThrow('tint must be #rrggbb');
  expect(() => parseStack('demo', `[[tab]]\nname="a"\n  [[tab.split]]\n  direction="right"\n  tint="nope"\n`)).toThrow(
    GhosttackError,
  );
  expect(() => parseStack('demo', `[[tab]]\nname="a"\n  [[tab.split]]\n  direction="right"\n  tint="nope"\n`)).toThrow(
    'tint must be #rrggbb',
  );
});

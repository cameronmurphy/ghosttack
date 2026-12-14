import pkg from '../package.json' with { type: 'json' };

/**
 * The version this build reports.
 *
 * Read from package.json rather than kept alongside it, so releasing is still a
 * one-line change and a compiled binary can't disagree with the package it
 * came from. JSON imports are part of the module graph, so `bun build --compile`
 * bakes the value in.
 */
export const VERSION: string = pkg.version;

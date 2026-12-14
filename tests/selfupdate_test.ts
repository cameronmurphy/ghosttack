import { expect, test } from 'bun:test';
import { assetName, checksumFor, hostTarget, compareVersions, looksExecutable, sha256Hex } from '../src/selfupdate.ts';
import { VERSION } from '../src/version.ts';

test('versions compare numerically, not as strings', () => {
  expect(compareVersions('0.0.4', '0.0.3')).toEqual(1);
  expect(compareVersions('0.0.3', '0.0.4')).toEqual(-1);
  expect(compareVersions('0.0.3', '0.0.3')).toEqual(0);
  // The string comparison every hand-rolled version check gets wrong.
  expect(compareVersions('0.0.10', '0.0.9')).toEqual(1);
  expect(compareVersions('0.10.0', '0.9.0')).toEqual(1);
  expect(compareVersions('1.0.0', '0.99.99')).toEqual(1);
});

test('a leading v on the tag makes no difference', () => {
  expect(compareVersions('v0.0.4', '0.0.3')).toEqual(1);
  expect(compareVersions('v0.0.3', '0.0.3')).toEqual(0);
});

test('missing parts count as zero', () => {
  expect(compareVersions('1', '1.0.0')).toEqual(0);
  expect(compareVersions('1.1', '1.0.9')).toEqual(1);
});

test('the asset name matches what the build publishes', () => {
  // .github/workflows/build.yml compiles to ghosttack-<target>.
  expect(assetName('aarch64-apple-darwin')).toEqual('ghosttack-aarch64-apple-darwin');
  expect(assetName('x86_64-apple-darwin')).toEqual('ghosttack-x86_64-apple-darwin');
});

test('the host is named by the same triple releases have always used', () => {
  // Installed binaries look for their own triple, so a rename would strand them.
  expect(hostTarget('arm64', 'darwin')).toEqual('aarch64-apple-darwin');
  expect(hostTarget('x64', 'darwin')).toEqual('x86_64-apple-darwin');
  expect(assetName()).toEqual(`ghosttack-${hostTarget()}`);
});

test('the version is baked in from package.json', async () => {
  const raw = await Bun.file(new URL('../package.json', import.meta.url)).text();
  expect(VERSION).toEqual(JSON.parse(raw).version);
  expect(/^\d+\.\d+\.\d+$/.test(VERSION), `${VERSION} should be x.y.z`).toBe(true);
});

test('only a Mach-O binary is allowed to replace ghosttack', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  // Thin 64-bit, which is what bun build --compile emits, and a universal wrapper.
  expect(looksExecutable(bytes(0xcf, 0xfa, 0xed, 0xfe, 0x0c))).toBe(true);
  expect(looksExecutable(bytes(0xca, 0xfe, 0xba, 0xbe, 0x00))).toBe(true);

  // A GitHub error page, an empty body, a truncated download.
  expect(!looksExecutable(new TextEncoder().encode('<!DOCTYPE html>'))).toBe(true);
  expect(!looksExecutable(bytes())).toBe(true);
  expect(!looksExecutable(bytes(0xcf, 0xfa))).toBe(true);
  // An ELF binary — right idea, wrong platform.
  expect(!looksExecutable(bytes(0x7f, 0x45, 0x4c, 0x46))).toBe(true);
});

test('sha256 matches the reference digest', async () => {
  // The empty-string and "abc" digests from FIPS 180-4.
  expect(await sha256Hex(new Uint8Array())).toEqual('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  expect(await sha256Hex(new TextEncoder().encode('abc'))).toEqual(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('a hash is picked out of a sha256sum manifest', () => {
  const manifest = [
    'aa'.repeat(32) + '  ghosttack-aarch64-apple-darwin',
    'bb'.repeat(32) + '  ghosttack-x86_64-apple-darwin',
    '',
  ].join('\n');

  expect(checksumFor(manifest, 'ghosttack-aarch64-apple-darwin')).toEqual('aa'.repeat(32));
  expect(checksumFor(manifest, 'ghosttack-x86_64-apple-darwin')).toEqual('bb'.repeat(32));
  // Not listed is null, so the caller refuses rather than skipping the check.
  expect(checksumFor(manifest, 'ghosttack-aarch64-unknown-linux-gnu')).toEqual(null);
  expect(checksumFor('', 'ghosttack-aarch64-apple-darwin')).toEqual(null);
});

test('binary-mode and uppercase manifests still parse', () => {
  expect(checksumFor('CC'.repeat(32) + ' *ghosttack-aarch64-apple-darwin', 'ghosttack-aarch64-apple-darwin')).toEqual(
    'cc'.repeat(32),
  );
});

test('a name that merely contains ours is not a match', () => {
  const manifest = 'dd'.repeat(32) + '  ghosttack-aarch64-apple-darwin.sig';
  expect(checksumFor(manifest, 'ghosttack-aarch64-apple-darwin')).toEqual(null);
});

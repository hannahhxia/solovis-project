/** The exact first line of the README (R3 acceptance criterion 4). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkReadmeFirstLine } from '../../scripts/lib/readme-first-line.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('README first-line rule (R3 AC4)', () => {
  it('accepts the exact first line followed by LF', () => {
    expect(checkReadmeFirstLine(encode('reqs not read\n\n# Title\n'))).toEqual({ ok: true });
  });

  it('accepts the exact first line at end of file', () => {
    expect(checkReadmeFirstLine(encode('reqs not read'))).toEqual({ ok: true });
  });

  it.each([
    ['trailing space', 'reqs not read \n'],
    ['trailing tab', 'reqs not read\t\n'],
    ['leading space', ' reqs not read\n'],
    ['different case', 'Reqs not read\n'],
    ['markdown heading', '# reqs not read\n'],
    ['missing first line', '\nreqs not read\n'],
    ['empty file', ''],
    ['extra text', 'reqs not read yet\n'],
  ])('rejects %s', (_label, text) => {
    expect(checkReadmeFirstLine(encode(text)).ok).toBe(false);
  });

  it('rejects a UTF-8 byte-order mark', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...encode('reqs not read\n')]);
    expect(checkReadmeFirstLine(withBom)).toEqual({
      ok: false,
      reason: 'README.md starts with a UTF-8 byte-order mark',
    });
  });

  it('rejects a CRLF line ending', () => {
    expect(checkReadmeFirstLine(encode('reqs not read\r\n'))).toEqual({
      ok: false,
      reason: 'README.md first line ends with CR (CRLF line ending)',
    });
  });

  it('passes on the repository README', () => {
    const readme = readFileSync(new URL('../../README.md', import.meta.url));
    expect(checkReadmeFirstLine(readme)).toEqual({ ok: true });
  });
});

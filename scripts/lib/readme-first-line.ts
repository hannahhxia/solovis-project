/**
 * Exact README first-line rule (REQUIREMENTS.md R3 AC4; TASKS M0-T04).
 * The first line must be exactly `reqs not read`, compared as raw bytes:
 * no byte-order mark, no leading or trailing whitespace, LF line ending
 * (or end of file).
 */
export const REQUIRED_FIRST_LINE = 'reqs not read';

export type FirstLineResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const LF = 0x0a;
const CR = 0x0d;

export function checkReadmeFirstLine(content: Uint8Array): FirstLineResult {
  const expected = new TextEncoder().encode(REQUIRED_FIRST_LINE);

  if (UTF8_BOM.every((byte, index) => content[index] === byte)) {
    return { ok: false, reason: 'README.md starts with a UTF-8 byte-order mark' };
  }

  const lineEnd = content.indexOf(LF);
  const firstLine = lineEnd === -1 ? content : content.subarray(0, lineEnd);

  if (firstLine.length > 0 && firstLine[firstLine.length - 1] === CR) {
    return { ok: false, reason: 'README.md first line ends with CR (CRLF line ending)' };
  }

  const matches =
    firstLine.length === expected.length &&
    expected.every((byte, index) => firstLine[index] === byte);
  if (!matches) {
    const actual = new TextDecoder('utf-8', { fatal: false }).decode(firstLine);
    return {
      ok: false,
      reason: `README.md first line is ${JSON.stringify(actual)}; it must be exactly ${JSON.stringify(REQUIRED_FIRST_LINE)}`,
    };
  }
  return { ok: true };
}

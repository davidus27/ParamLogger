// Control characters other than tab, CR and LF, plus the replacement
// character that toText() produces for invalid UTF-8.
const UNDECODABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFD]/g;
// Not global: test() on a /g regex resumes from the previous call's lastIndex.
const HAS_UNDECODABLE = new RegExp(UNDECODABLE.source);

/**
 * Return the part of a raw form body before the first binary field name.
 *
 * Runs on the raw text, before percent-decoding, so encoded payloads such as
 * `a%00b` are kept. Once a name holds 2 or more undecodable characters the
 * rest is cut, because `&` bytes inside binary data can't be told apart from
 * real field separators.
 */
export function textBeforeBinary(text: string): string {
  if (!HAS_UNDECODABLE.test(text)) return text;
  let start = 0;
  while (start < text.length) {
    const amp = text.indexOf('&', start);
    const end = amp === -1 ? text.length : amp;
    const name = text.slice(start, end).split('=', 1)[0];
    if ((name.match(UNDECODABLE)?.length ?? 0) >= 2) return text.slice(0, start);
    start = end + 1;
  }
  return text;
}

import { describe, it, expect } from 'vitest';
import { textBeforeBinary } from '../form';

// Caido's toText() decodes the body as UTF-8 and replaces invalid bytes with U+FFFD.
function toText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function fromHex(hex: string): string {
  return toText(Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16)));
}

// Each character below U+0100 is one raw byte, so '\xe9' is a lone Latin-1 byte.
function fromRaw(raw: string): string {
  return toText(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
}

async function compress(text: string, format: CompressionFormat): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream(format));
  return toText(new Uint8Array(await new Response(stream).arrayBuffer()));
}

function names(text: string): string[] {
  return [...new URLSearchParams(text).keys()];
}

function formOf(fields: number): string {
  return Array.from({ length: fields }, (_, i) => `field${i}=v${(i * 7919) % 1000}x${i * 31}`).join('&');
}

const SIZES = Array.from({ length: 200 }, (_, i) => i + 1);

describe('textBeforeBinary: readable bodies', () => {
  it.each([
    '',
    'a=1',
    'user=alice&token=abc123',
    'flag',
    'a=1&&b=2&',
    'q=a%20b&x=%3D%26',
    formOf(200),
  ])('returns %j unchanged', (text) => {
    expect(textBeforeBinary(text)).toBe(text);
  });
});

describe('textBeforeBinary: compressed bodies', () => {
  it('drops every gzip body completely, whatever its size', async () => {
    for (const size of SIZES) {
      expect(textBeforeBinary(await compress(formOf(size), 'gzip'))).toBe('');
    }
  });

  it('removes the flood of junk names from gzip bodies', async () => {
    const before = new Set<string>();
    const after = new Set<string>();
    for (const size of SIZES) {
      const text = await compress(formOf(size), 'gzip');
      names(text).forEach((n) => before.add(n));
      names(textBeforeBinary(text)).forEach((n) => after.add(n));
    }
    expect(before.size).toBeGreaterThan(50);
    expect(after.size).toBe(0);
  });

  // A deflate stream whose first byte is 0x3d ('=') gives a first name with
  // at most one undecodable character. The whole body then collapses into one
  // row with a fixed name, which merges across requests instead of flooding.
  it.each([
    ['deflate', 'x\uFFFD'],
    ['deflate-raw', ''],
  ] as const)('leaves at most one fixed junk name for %s bodies', async (format, leftover) => {
    const before = new Set<string>();
    const after = new Set<string>();
    for (const size of SIZES) {
      const text = await compress(formOf(size), format);
      const kept = names(textBeforeBinary(text));
      expect(kept.length).toBeLessThanOrEqual(1);
      names(text).forEach((n) => before.add(n));
      kept.forEach((n) => after.add(n));
    }
    expect(before.size).toBeGreaterThan(50);
    expect([...after].every((n) => n === leftover)).toBe(true);
  });

  it.each([
    // brotli of user=bob&token=abc123xyz: mostly literal, readable after 3 binary bytes
    ['short brotli', '8b0b80757365723d626f6226746f6b656e3d61626331323378797a03'],
    // brotli of a 26-field form
    [
      'brotli',
      '1ba501188cd4612d353732e9d4ac9c5b1950f50f3b28ebd48d057233479000d083644a15ef1739862db9dcce7febaf57dfc075b82704b6d5be266a9379277cf7f4035de25c2a894eb8b6996ee911c35a6179397350738beac4d5132a907532e0726988fee7792ec1de6ec9c4b351273acbba6666532f1cd63195e5ec46ed256b6aeb350b98770a8289d5124d68de4078d36493f7269e09',
    ],
    // zstd of a 15-field form
    [
      'zstd',
      '28b52ffd20ec0d040042091713b0a5d0063d190a9692d4e4254b2b7b8f88c195347421864b0c74a37387361fe20a697e812e390f4737f04c4e13f706c9a5c61d46f90cb926064f2c5754f175e516092f4cb834772b7347c4c70c57383f9e4b417870c360004020200e0026cb8864f98c2c9f9021080c040602038181660e14d540601c308ecc39bf4a12',
    ],
  ])('drops the junk names from a %s body', (_label, hex) => {
    const text = fromHex(hex);
    expect(names(text).length).toBeGreaterThanOrEqual(2);
    expect(textBeforeBinary(text)).toBe('');
  });
});

describe('textBeforeBinary: payloads that stay', () => {
  it('keeps percent-encoded control bytes and overlong UTF-8 in names and values', () => {
    const text = 'a%00b=1&x%0d%0aSet-Cookie:=injected&file%c0%ae%c0%ae=2&path=..%c0%af..%00';
    expect(textBeforeBinary(text)).toBe(text);
    expect(names(text)).toContain('a\0b');
    expect(names(text)).toContain('x\r\nSet-Cookie:');
  });

  it('keeps raw NUL, CRLF, overlong and Latin-1 bytes in values', () => {
    const text = fromRaw('note=a\x00\r\nb&path=..\xc0\xae..\xc0\xaf&city=Z\xfcrich&ok=1');
    expect(textBeforeBinary(text)).toBe(text);
    expect(names(text)).toEqual(['note', 'path', 'city', 'ok']);
  });

  it('keeps a binary value, including & and = bytes inside it', () => {
    const text = fromRaw('d=\x1f\x8b\x08\x00\x00=\x00&ok=1');
    expect(textBeforeBinary(text)).toBe(text);
    expect(names(text)).toEqual(['d', 'ok']);
  });

  it('keeps UTF-8 names', () => {
    const text = 'prénom=Ana&名前=太郎&emoji😀=1';
    expect(textBeforeBinary(text)).toBe(text);
  });

  it('keeps names with one stray raw byte', () => {
    const text = fromRaw('pr\xe9nom=Ana&adm\x00in=1&last=x');
    expect(textBeforeBinary(text)).toBe(text);
    expect(names(text)).toEqual(['pr\uFFFDnom', 'adm\0in', 'last']);
  });

  it('does not count tab, CR and LF in names', () => {
    const text = 'a\tb\r\nc\td=1&ok=2';
    expect(textBeforeBinary(text)).toBe(text);
  });
});

describe('textBeforeBinary: repeated calls', () => {
  it('gives the same result whatever was checked before', () => {
    // The first body's binary name sits further in than the whole second body.
    const late = 'session_identifier=1&\x00\x01=2';
    const early = '\x00\x01=2';
    for (let i = 0; i < 3; i++) {
      expect(textBeforeBinary(late)).toBe('session_identifier=1&');
      expect(textBeforeBinary(early)).toBe('');
      expect(textBeforeBinary('a=1&b=2')).toBe('a=1&b=2');
    }
  });
});

describe('textBeforeBinary: where it cuts', () => {
  it('cuts at a name with two undecodable characters and keeps what came before', () => {
    expect(textBeforeBinary('id=1&\x00\x01=2&ok=3')).toBe('id=1&');
    expect(textBeforeBinary('id=1&a\uFFFDb\uFFFD=2')).toBe('id=1&');
    expect(textBeforeBinary('id=1&\x7f\x1f')).toBe('id=1&');
  });

  it('drops a name with two raw non-UTF-8 bytes and every field after it', () => {
    const text = fromRaw('ok=1&caf\xe9\xe9=2&after=3');
    expect(names(textBeforeBinary(text))).toEqual(['ok']);
  });

  it('drops unencoded Shift_JIS names', () => {
    const text = fromRaw('ok=1&\x96\xbc\x91\x4f=x');
    expect(names(textBeforeBinary(text))).toEqual(['ok']);
  });

  it('keeps id and blob but loses ok when a raw gzip value contains &', () => {
    // A field whose raw value is gzip (of user=u10645&scope=read&token=t506481b)
    // with an & byte in it, followed by a real field.
    const text =
      'id=1&blob=' +
      fromHex(
        '1f8b08000000000002132b2d4e2db22d3534303331552b4ece2f48b52d4a4d4c512bc9cf4ecdb32d31058a5b182601002cbf5d2625000000',
      ) +
      '&ok=1';
    expect(names(textBeforeBinary(text))).toEqual(['id', 'blob']);
  });
});

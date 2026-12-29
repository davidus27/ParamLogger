import { describe, it, expect } from 'vitest';
import type { Request } from '@caido/sdk-backend';
import { ParameterLocation } from '@param-logger/shared';
import { parseRequest } from '../parser';

const GZIP_FORM =
  '1f8b08000000000000132b2c4d2daab4553577d2ce4dd50651992940ca0584d5f20b528b124b32f3f3fc1273536d7d53d5ca128b32139372528b411a802a00e9c6d9813d000000';
const GZIP_VALUE =
  '1f8b08000000000002132b2d4e2db22d3534303331552b4ece2f48b52d4a4d4c512bc9cf4ecdb32d31058a5b182601002cbf5d2625000000';

function bytes(hex: string): number[] {
  return (hex.match(/../g) ?? []).map((h) => parseInt(h, 16));
}

function ascii(text: string): number[] {
  return [...new TextEncoder().encode(text)];
}

function formRequest(body: number[], contentType = 'application/x-www-form-urlencoded'): Request {
  const text = new TextDecoder().decode(Uint8Array.from(body));
  return {
    getId: () => '1',
    getHost: () => 'example.com',
    getPath: () => '/graphql',
    getMethod: () => 'POST',
    getQuery: () => 'op=Me',
    getHeaders: () => ({ 'Content-Type': [contentType] }),
    getBody: () => ({ toText: () => text }),
    getCreatedAt: () => new Date(0),
  } as unknown as Request;
}

function formParams(request: Request): [string, string][] {
  return parseRequest(request)
    .parameters.filter((p) => p.location === ParameterLocation.FORM)
    .map((p) => [p.name, p.value]);
}

describe('parseRequest: form bodies', () => {
  it('parses a readable form as before', () => {
    const request = formRequest(ascii('user=alice&token=abc%20123&empty='));
    expect(formParams(request)).toEqual([
      ['user', 'alice'],
      ['token', 'abc 123'],
      ['empty', ''],
    ]);
  });

  it('records no form parameters for a gzip body, and still parses the rest', () => {
    const request = formRequest(bytes(GZIP_FORM), 'application/x-www-form-urlencoded; charset=UTF-8');
    expect(formParams(request)).toEqual([]);
    expect(parseRequest(request).parameters).toContainEqual({
      location: ParameterLocation.QUERY,
      name: 'op',
      value: 'Me',
    });
  });

  it('keeps the fields before a binary name', () => {
    const request = formRequest([...ascii('id=1&blob='), ...bytes(GZIP_VALUE), ...ascii('&ok=1')]);
    expect(formParams(request).map(([name]) => name)).toEqual(['id', 'blob']);
  });

  it('decodes percent-encoded payloads in names', () => {
    const request = formRequest(ascii('a%00b=1&x%0d%0aSet-Cookie:=injected'));
    expect(formParams(request)).toEqual([
      ['a\0b', '1'],
      ['x\r\nSet-Cookie:', 'injected'],
    ]);
  });

  it('keeps names with one stray raw byte and raw bytes in values', () => {
    const request = formRequest([
      ...ascii('pr'), 0xe9, ...ascii('nom=Ana&note=a'), 0x00, 0x0d, 0x0a, ...ascii('b'),
    ]);
    expect(formParams(request)).toEqual([
      ['pr\uFFFDnom', 'Ana'],
      ['note', 'a\0\r\nb'],
    ]);
  });
});

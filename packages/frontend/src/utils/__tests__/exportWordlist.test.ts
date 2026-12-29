import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { buildWordlist, wordlistFilename, downloadText } from '../exportWordlist';

const named = (...names: string[]) => names.map((name) => ({ name }));

describe('buildWordlist', () => {
  it('returns an empty list for no parameters', () => {
    expect(buildWordlist([])).toEqual([]);
  });

  it('deduplicates names across endpoints and locations', () => {
    expect(buildWordlist(named('id', 'token', 'id', 'id'))).toEqual(['id', 'token']);
  });

  it('keeps the order of first appearance', () => {
    expect(buildWordlist(named('redirect', 'id', 'q', 'id', 'redirect'))).toEqual([
      'redirect',
      'id',
      'q',
    ]);
  });

  it('is case-sensitive', () => {
    expect(buildWordlist(named('userId', 'userid', 'USERID'))).toEqual([
      'userId',
      'userid',
      'USERID',
    ]);
  });

  it('keeps nested JSON and GraphQL names as shown', () => {
    expect(buildWordlist(named('user.roles[]', 'data.items[0].id', 'field.name'))).toEqual([
      'user.roles[]',
      'data.items[0].id',
      'field.name',
    ]);
  });

  it('skips empty and whitespace-only names', () => {
    expect(buildWordlist(named('', ' ', '\t', 'a'))).toEqual(['a']);
  });

  it('skips names containing line breaks', () => {
    expect(buildWordlist(named('a\nb', 'c\rd', 'e\r\n', 'ok'))).toEqual(['ok']);
  });

  it('keeps names with inner or surrounding spaces untouched', () => {
    expect(buildWordlist(named('my param', ' padded '))).toEqual(['my param', ' padded ']);
  });
});

describe('wordlistFilename', () => {
  it('uses the project name', () => {
    expect(wordlistFilename('acme')).toBe('params-acme.txt');
  });

  it('keeps letters, digits, dots, dashes and underscores', () => {
    expect(wordlistFilename('Acme_Prod-2.1')).toBe('params-Acme_Prod-2.1.txt');
  });

  it('collapses runs of unsafe characters to a single dash', () => {
    expect(wordlistFilename('Acme / Prod: "API"')).toBe('params-Acme-Prod-API.txt');
  });

  it('trims leading and trailing dashes and dots', () => {
    expect(wordlistFilename('../secret/..')).toBe('params-secret.txt');
    expect(wordlistFilename('  spaced  ')).toBe('params-spaced.txt');
  });

  it('replaces non-ASCII characters', () => {
    expect(wordlistFilename('Projekt Žilina')).toBe('params-Projekt-ilina.txt');
  });

  it('falls back to params.txt without a usable name', () => {
    expect(wordlistFilename()).toBe('params.txt');
    expect(wordlistFilename(null)).toBe('params.txt');
    expect(wordlistFilename('')).toBe('params.txt');
    expect(wordlistFilename('///')).toBe('params.txt');
  });
});

describe('downloadText', () => {
  let createObjectURL: Mock<(obj: Blob | MediaSource) => string>;
  let revokeObjectURL: Mock<(url: string) => void>;
  let clicked: HTMLAnchorElement[];
  const original = {
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  beforeEach(() => {
    vi.useFakeTimers();
    createObjectURL = vi.fn((_obj: Blob | MediaSource) => 'blob:mock-url');
    revokeObjectURL = vi.fn((_url: string) => {});
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.isConnected).toBe(true);
      clicked.push(this);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    URL.createObjectURL = original.createObjectURL;
    URL.revokeObjectURL = original.revokeObjectURL;
  });

  it('clicks a hidden download link for a plain-text blob', async () => {
    downloadText('params-acme.txt', 'id\ntoken\n');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('text/plain;charset=utf-8');
    expect(await blob.text()).toBe('id\ntoken\n');

    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('params-acme.txt');
    expect(clicked[0].getAttribute('href')).toBe('blob:mock-url');
  });

  it('removes the link and revokes the URL after the click', () => {
    downloadText('params.txt', 'id\n');

    expect(document.querySelector('a[download]')).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('cleans up even when the click throws', () => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(() => downloadText('params.txt', 'id\n')).toThrow('blocked');
    expect(document.querySelector('a[download]')).toBeNull();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });
});

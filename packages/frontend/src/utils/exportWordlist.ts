import type { Parameter } from '@param-logger/shared';

/**
 * Unique parameter names in first-seen order, for a one-name-per-line
 * wordlist. Dedup is case-sensitive. Blank names and names containing line
 * breaks are skipped, since they would corrupt the list.
 */
export function buildWordlist(parameters: readonly Pick<Parameter, 'name'>[]): string[] {
  const names = new Set<string>();
  for (const { name } of parameters) {
    if (name.trim() && !/[\r\n]/.test(name)) names.add(name);
  }
  return [...names];
}

/**
 * `params-<project>.txt`, with characters outside `[A-Za-z0-9._-]` collapsed
 * to `-`, or `params.txt` when there is no usable project name.
 */
export function wordlistFilename(projectName?: string | null): string {
  const slug = (projectName ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return slug ? `params-${slug}.txt` : 'params.txt';
}

/** Download `text` as a UTF-8 plain-text file named `filename`. */
export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Revoking synchronously after click() can abort the download in some engines.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

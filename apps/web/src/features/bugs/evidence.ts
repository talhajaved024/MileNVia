/*
 * Evidence for a bug report (`reportBug` part `file`): at most one file of a type and size the server's catalog allows
 * (contract 0.21.0: `bugEvidenceTypes`, `limits.bugFileMinBytes`/`bugFileMaxBytes`). These checks only give early,
 * specific feedback; the server decodes and re-encodes every screenshot, checks text again and has the final word
 * (400/413 INVALID_FILE, 413 STORAGE_LIMIT).
 *
 * Whatever the source (browse, drop, paste), the part is renamed to a neutral name with the catalog's MIME type and
 * first extension: a local file name can carry personal details and must never reach the server, and the server
 * requires the extension to match the type.
 */
import type { EvidenceType } from '@/api/lookups';

export type EvidenceKind = 'image' | 'text';
export interface Evidence {
  file: File;
  kind: EvidenceKind;
  /** First lines of a text snippet, for the preview. */
  excerpt?: string;
}
export type EvidenceResult = { ok: true; evidence: Evidence } | { ok: false; error: string };
/** What the server accepts, from the catalog. */
export interface EvidenceRules {
  types: readonly EvidenceType[];
  minBytes: number;
  maxBytes: number;
}

/** Byte signatures, keyed by MIME code; a type the catalog offers without one is checked by the server alone. */
const SIGNATURES: Record<string, number[]> = {
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff],
};
/** Control characters the server refuses in text: U+0000–U+001F except tab, newline and carriage return. */
export function hasControlCharacters(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return true;
  }
  return false;
}
const EXCERPT_LINES = 8;

export const formatBytes = (bytes: number) =>
  bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

export const acceptOf = (rules: EvidenceRules) => rules.types.flatMap((t) => [t.code, ...t.extensions]).join(',');
export const sizeLimitCopy = (rules: EvidenceRules) => `Files can be at most ${rules.maxBytes.toLocaleString('en-US')} bytes (${formatBytes(rules.maxBytes)}).`;
export const typesCopy = (rules: EvidenceRules) => `Attach one ${rules.types.map((t) => t.label).join(', ')} file.`;

const kindOf = (code: string): EvidenceKind => (code.startsWith('text/') ? 'text' : 'image');
const textType = (rules: EvidenceRules) => rules.types.find((t) => kindOf(t.code) === 'text');

async function head(blob: Blob, n: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(0, n).arrayBuffer());
}

/** Plain-text check matching the server: UTF-8, not blank, no control characters. */
export function textProblem(text: string): string | null {
  if (!text.trim()) return 'The text is empty.';
  if (hasControlCharacters(text)) return 'The text contains control characters. Copy it again as plain text.';
  return null;
}

const excerptOf = (text: string) => text.split(/\r?\n/).slice(0, EXCERPT_LINES).join('\n');

function sizeProblem(size: number, rules: EvidenceRules): string | null {
  if (size < rules.minBytes) return 'The file is empty.';
  if (size > rules.maxBytes) return `The file is ${formatBytes(size)}. ${sizeLimitCopy(rules)}`;
  return null;
}

/** The catalog type a file claims, by MIME type or, when the browser gives none, by extension. */
function typeOf(input: File, rules: EvidenceRules): EvidenceType | undefined {
  const mime = input.type.toLowerCase().split(';')[0]?.trim() ?? '';
  const name = input.name.toLowerCase();
  return rules.types.find((t) => (mime ? t.code === mime : t.extensions.some((x) => name.endsWith(x))));
}

/** The neutral part name the server expects for a type (`screenshot` or `snippet` plus the first catalog extension). */
export const neutralName = (type: EvidenceType) => `${kindOf(type.code) === 'text' ? 'snippet' : 'screenshot'}${type.extensions[0] ?? ''}`;

/** Validate a browsed, dropped or pasted file and wrap it under a neutral name and exact type. */
export async function prepareEvidence(input: File, rules: EvidenceRules): Promise<EvidenceResult> {
  const size = sizeProblem(input.size, rules);
  if (size) return { ok: false, error: size };
  const type = typeOf(input, rules);
  if (!type) return { ok: false, error: `${input.name ? `“${input.name}” cannot be attached. ` : ''}${typesCopy(rules)}` };
  if (kindOf(type.code) === 'image') {
    const signature = SIGNATURES[type.code];
    if (signature) {
      const bytes = await head(input, signature.length);
      if (!signature.every((b, i) => bytes[i] === b)) return { ok: false, error: `This file is not a real ${type.label} image. Save the screenshot again and attach it.` };
    }
    return { ok: true, evidence: { kind: 'image', file: new File([input], neutralName(type), { type: type.code }) } };
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer());
  } catch {
    return { ok: false, error: 'The text file is not UTF-8. Save it as UTF-8 plain text and attach it again.' };
  }
  const problem = textProblem(text);
  if (problem) return { ok: false, error: problem };
  return { ok: true, evidence: { kind: 'text', file: new File([input], neutralName(type), { type: type.code }), excerpt: excerptOf(text) } };
}

/** Pasted code or log text becomes a text attachment, when the catalog accepts text. */
export function snippetEvidence(text: string, rules: EvidenceRules): EvidenceResult {
  const type = textType(rules);
  if (!type) return { ok: false, error: typesCopy(rules) };
  const problem = textProblem(text);
  if (problem) return { ok: false, error: problem };
  const file = new File([text], neutralName(type), { type: type.code });
  const size = sizeProblem(file.size, rules);
  if (size) return { ok: false, error: size };
  return { ok: true, evidence: { kind: 'text', file, excerpt: excerptOf(text) } };
}

/** The text attachment name for copy ("snippet.txt"), or null when the catalog accepts no text. */
export const snippetName = (rules: EvidenceRules) => {
  const type = textType(rules);
  return type ? neutralName(type) : null;
};

/** Pasted text that reads like code or a log (several lines), worth offering as a snippet attachment. */
export const looksLikeCode = (text: string) => text.split(/\r?\n/).length >= 6 || (text.length >= 400 && /\n/.test(text));

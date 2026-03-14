/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Transforms text into speech-friendly format.
 *
 * This mirrors the existing packages/core/src/voice/responseFormatter.ts
 * in the gemini-cli codebase. The prototype includes a simplified version
 * that demonstrates the key transformations.
 *
 * Transformations (in order):
 * 1. Strip ANSI escape codes
 * 2. Collapse fenced code blocks to summaries
 * 3. Collapse stack traces to first frame + count
 * 4. Strip markdown syntax (bold, italic, headings, links, lists)
 * 5. Abbreviate deep file paths
 * 6. Normalize whitespace
 * 7. Truncate to maxLength
 */
export function formatForSpeech(
  text: string,
  options: { maxLength?: number; pathDepth?: number } = {},
): string {
  const maxLength = options.maxLength ?? 300;
  const pathDepth = options.pathDepth ?? 2;

  if (!text) return '';

  let out = text;

  // 1. Strip ANSI escape codes
  // eslint-disable-next-line no-control-regex
  out = out.replace(/\x1b(?:\[[0-9;]*[mGKHF]|\][^\x07\x1b]*\x07|[()][AB012])/g, '');

  // 2. Collapse fenced code blocks
  out = out.replace(/```[^\n]*\n([\s\S]*?)```/g, (_match, body: string) => {
    const trimmed = body.trim();
    const lines = trimmed.split('\n').length;
    if (lines > 3) {
      return `(code block, ${lines} lines)`;
    }
    return trimmed;
  });

  // 3. Collapse stack traces (2+ "at" frames)
  out = out.replace(/(?:^[ \t]+at [^\n]+(?:\n|$)){2,}/gm, (block) => {
    const lines = block.trim().split('\n');
    const rest = lines.length - 1;
    return `${lines[0]} (and ${rest} more frame${rest === 1 ? '' : 's'})\n`;
  });

  // 4. Strip markdown syntax
  out = out
    .replace(/`([^`]+)`/g, '$1')                           // inline code
    .replace(/\*{1,2}([^*\n]+)\*{1,2}/g, '$1')            // bold/italic
    .replace(/_{1,2}([^_\n]+)_{1,2}/g, '$1')              // underscore bold/italic
    .replace(/^>\s?/gm, '')                                // blockquotes
    .replace(/^#{1,6}\s+/gm, '')                           // headings
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')              // links
    .replace(/^[ \t]*(?:[-*]|\d+\.)\s+/gm, '');           // list markers

  // 5. Abbreviate deep file paths
  out = out.replace(
    /(?:\/[-\w.@]+){4,}/g,
    (path) => {
      const segments = path.split('/').filter(Boolean);
      if (segments.length > pathDepth) {
        return '…/' + segments.slice(-pathDepth).join('/');
      }
      return path;
    },
  );

  // 6. Normalize whitespace
  out = out.replace(/\n{3,}/g, '\n\n').trim();

  // 7. Truncate
  if (out.length > maxLength) {
    out = out.slice(0, maxLength).trimEnd() + '…';
  }

  return out;
}

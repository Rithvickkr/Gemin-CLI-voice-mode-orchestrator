/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from 'vitest';
import { formatForSpeech } from './responseFormatter.js';

describe('formatForSpeech', () => {
  describe('edge cases', () => {
    it('returns empty string for empty input', () => {
      expect(formatForSpeech('')).toBe('');
    });

    it('returns plain text unchanged', () => {
      expect(formatForSpeech('Hello world')).toBe('Hello world');
    });
  });

  describe('ANSI stripping', () => {
    it('strips color codes', () => {
      expect(formatForSpeech('\x1b[31mError\x1b[0m')).toBe('Error');
    });

    it('strips bold codes', () => {
      expect(formatForSpeech('\x1b[1mBold\x1b[22m text')).toBe('Bold text');
    });
  });

  describe('code block collapsing', () => {
    it('collapses large code blocks to summary', () => {
      const code = '```typescript\nline1\nline2\nline3\nline4\nline5\n```';
      const result = formatForSpeech(code);
      expect(result).toContain('code block');
      expect(result).toContain('5 lines');
    });

    it('preserves short code blocks', () => {
      const code = '```\nconsole.log("hi")\n```';
      const result = formatForSpeech(code);
      expect(result).toBe('console.log("hi")');
    });
  });

  describe('markdown stripping', () => {
    it('strips bold **text**', () => {
      expect(formatForSpeech('**Error**: failed')).toBe('Error: failed');
    });

    it('strips inline code backticks', () => {
      expect(formatForSpeech('Run `npm install`')).toBe('Run npm install');
    });

    it('strips heading markers', () => {
      expect(formatForSpeech('## Results')).toBe('Results');
    });

    it('strips link syntax', () => {
      expect(formatForSpeech('[Gemini](https://ai.google.dev)')).toBe('Gemini');
    });

    it('strips blockquote prefix', () => {
      expect(formatForSpeech('> This is a quote')).toBe('This is a quote');
    });

    it('strips list markers', () => {
      expect(formatForSpeech('- item one\n- item two')).toBe('item one\nitem two');
    });

    it('strips ordered list markers', () => {
      expect(formatForSpeech('1. first\n2. second')).toBe('first\nsecond');
    });
  });

  describe('stack trace collapsing', () => {
    it('collapses multi-frame stack trace', () => {
      const trace = [
        '    at Object.open (/project/src/file.ts:10:5)',
        '    at Module._load (/project/node_modules/loader.js:20:3)',
        '    at Function.load (/project/src/other.js:30:3)',
      ].join('\n');
      const result = formatForSpeech(trace);
      expect(result).toContain('more frame');
    });
  });

  describe('path abbreviation', () => {
    it('abbreviates deep paths', () => {
      const result = formatForSpeech('Error at /home/user/project/packages/core/src/tools/file.ts');
      expect(result).toContain('…/');
    });
  });

  describe('truncation', () => {
    it('truncates long text', () => {
      const long = 'word '.repeat(200);
      const result = formatForSpeech(long, { maxLength: 50 });
      expect(result.length).toBeLessThanOrEqual(51); // 50 + ellipsis
      expect(result).toContain('…');
    });

    it('does not truncate short text', () => {
      expect(formatForSpeech('short', { maxLength: 100 })).toBe('short');
    });
  });

  describe('whitespace normalization', () => {
    it('collapses multiple blank lines', () => {
      expect(formatForSpeech('para1\n\n\n\n\npara2')).toBe('para1\n\npara2');
    });

    it('trims leading/trailing whitespace', () => {
      expect(formatForSpeech('  hello  ')).toBe('hello');
    });
  });
});

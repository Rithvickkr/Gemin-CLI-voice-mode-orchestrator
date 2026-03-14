/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SessionBridge } from './sessionBridge.js';
import { TranscriptManager } from './transcriptManager.js';

describe('SessionBridge', () => {
  let bridge: SessionBridge;

  beforeEach(() => {
    bridge = new SessionBridge();
  });

  describe('buildVoiceContext', () => {
    it('builds context from text history', () => {
      const history = [
        { role: 'user' as const, text: 'What is TypeScript?' },
        { role: 'model' as const, text: 'TypeScript is a typed superset of JavaScript.' },
      ];
      const context = bridge.buildVoiceContext(history, 'You are helpful.', ['read_file']);
      expect(context.systemInstruction).toContain('You are helpful.');
      expect(context.systemInstruction).toContain('Previous conversation context');
      expect(context.recentHistory).toHaveLength(2);
      expect(context.activeTools).toEqual(['read_file']);
    });

    it('limits history to maxTurns', () => {
      const history = Array.from({ length: 30 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'model') as 'user' | 'model',
        text: `Message ${i}`,
      }));
      const context = bridge.buildVoiceContext(history, '', [], { maxTurns: 5 });
      // maxTurns=5 means we slice last 10 messages, then trim by token estimate
      expect(context.recentHistory.length).toBeLessThanOrEqual(10);
    });

    it('truncates long messages in context', () => {
      const history = [
        { role: 'user' as const, text: 'A'.repeat(500) },
      ];
      const context = bridge.buildVoiceContext(history, '', []);
      // The system instruction should contain truncated text
      expect(context.systemInstruction).toContain('…');
    });

    it('handles empty history', () => {
      const context = bridge.buildVoiceContext([], 'System prompt', []);
      expect(context.systemInstruction).toContain('System prompt');
      expect(context.systemInstruction).toContain('new voice conversation');
      expect(context.recentHistory).toHaveLength(0);
    });

    it('adds voice mode instruction', () => {
      const context = bridge.buildVoiceContext(
        [{ role: 'user', text: 'Hello' }],
        '',
        [],
      );
      expect(context.systemInstruction).toContain('voice mode');
    });

    it('respects maxTokensEstimate', () => {
      const longHistory = Array.from({ length: 20 }, (_, i) => ({
        role: 'user' as const,
        text: 'x'.repeat(1000), // 1000 chars each
      }));
      const context = bridge.buildVoiceContext(longHistory, '', [], {
        maxTokensEstimate: 500, // ~2000 chars
      });
      // Should only include 2 messages (2000 chars / 1000 per msg)
      expect(context.recentHistory.length).toBeLessThanOrEqual(2);
    });
  });

  describe('buildTextSyncMessage', () => {
    it('generates sync message from transcript', () => {
      const tm = new TranscriptManager();
      tm.addCommitted({ role: 'user', text: 'List files', timestamp: 1, wasInterrupted: false });
      tm.addCommitted({ role: 'model', text: 'Here are your files...', timestamp: 2, wasInterrupted: false });

      const msg = bridge.buildTextSyncMessage(tm, {
        durationMs: 30000,
        toolCallCount: 2,
        interruptionCount: 1,
      });

      expect(msg).toContain('Voice session summary');
      expect(msg).toContain('30s');
      expect(msg).toContain('2 tool calls');
      expect(msg).toContain('1 interruption');
      expect(msg).toContain('List files');
    });

    it('omits tool calls line when count is 0', () => {
      const tm = new TranscriptManager();
      const msg = bridge.buildTextSyncMessage(tm, {
        durationMs: 5000,
        toolCallCount: 0,
        interruptionCount: 0,
      });
      expect(msg).not.toContain('tool calls');
      expect(msg).not.toContain('interruption');
    });

    it('includes turn count', () => {
      const tm = new TranscriptManager();
      tm.addCommitted({ role: 'user', text: 'Q', timestamp: 1, wasInterrupted: false });
      tm.addCommitted({ role: 'model', text: 'A', timestamp: 2, wasInterrupted: false });
      const msg = bridge.buildTextSyncMessage(tm, {
        durationMs: 10000,
        toolCallCount: 0,
        interruptionCount: 0,
      });
      expect(msg).toContain('1 turns');
    });
  });

  describe('buildSessionSummary', () => {
    it('creates complete session summary', () => {
      const tm = new TranscriptManager();
      tm.addCommitted({ role: 'user', text: 'Hello', timestamp: 100, wasInterrupted: false });
      tm.addCommitted({ role: 'model', text: 'Hi there', timestamp: 200, wasInterrupted: false });

      const summary = bridge.buildSessionSummary(tm, 100, 3);
      expect(summary.startedAt).toBe(100);
      expect(summary.endedAt).toBeGreaterThan(0);
      expect(summary.turnCount).toBe(1);
      expect(summary.toolCallCount).toBe(3);
      expect(summary.interruptionCount).toBe(0);
      expect(summary.transcript).toHaveLength(2);
    });
  });
});

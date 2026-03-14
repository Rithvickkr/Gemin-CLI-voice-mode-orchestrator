/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { TranscriptManager } from './transcriptManager.js';

describe('TranscriptManager', () => {
  let tm: TranscriptManager;

  beforeEach(() => {
    tm = new TranscriptManager();
  });

  describe('initial state', () => {
    it('starts with empty committed list', () => {
      expect(tm.committed).toHaveLength(0);
    });

    it('starts with null partial', () => {
      expect(tm.partial).toBeNull();
    });

    it('full returns empty array', () => {
      expect(tm.full).toHaveLength(0);
    });

    it('length is 0', () => {
      expect(tm.length).toBe(0);
    });

    it('turnCount is 0', () => {
      expect(tm.turnCount).toBe(0);
    });

    it('interruptionCount is 0', () => {
      expect(tm.interruptionCount).toBe(0);
    });
  });

  describe('partial segments', () => {
    it('startPartial creates a new partial', () => {
      tm.startPartial('user');
      expect(tm.partial).not.toBeNull();
      expect(tm.partial!.role).toBe('user');
      expect(tm.partial!.text).toBe('');
      expect(tm.partial!.isPartial).toBe(true);
    });

    it('appendToPartial appends text', () => {
      tm.startPartial('user');
      tm.appendToPartial('Hello ');
      tm.appendToPartial('world');
      expect(tm.partial!.text).toBe('Hello world');
    });

    it('appendToPartial auto-creates partial if none exists', () => {
      tm.appendToPartial('Hello', 'user');
      expect(tm.partial).not.toBeNull();
      expect(tm.partial!.text).toBe('Hello');
    });

    it('updatePartial replaces text', () => {
      tm.startPartial('model');
      tm.appendToPartial('Partial');
      tm.updatePartial('Complete response');
      expect(tm.partial!.text).toBe('Complete response');
    });

    it('updatePartial does nothing with no partial', () => {
      tm.updatePartial('nothing');
      expect(tm.partial).toBeNull();
    });

    it('discardPartial removes partial without committing', () => {
      tm.startPartial('user');
      tm.appendToPartial('draft');
      tm.discardPartial();
      expect(tm.partial).toBeNull();
      expect(tm.committed).toHaveLength(0);
    });

    it('starting a new partial commits the existing one', () => {
      tm.startPartial('user');
      tm.appendToPartial('First');
      tm.startPartial('model');
      expect(tm.committed).toHaveLength(1);
      expect(tm.committed[0]!.text).toBe('First');
      expect(tm.committed[0]!.isPartial).toBe(false);
    });
  });

  describe('committing', () => {
    it('commitPartial moves partial to committed', () => {
      tm.startPartial('user');
      tm.appendToPartial('Hello Gemini');
      const result = tm.commitPartial();
      expect(result).not.toBeNull();
      expect(result!.text).toBe('Hello Gemini');
      expect(result!.isPartial).toBe(false);
      expect(result!.wasInterrupted).toBe(false);
      expect(tm.committed).toHaveLength(1);
      expect(tm.partial).toBeNull();
    });

    it('commitPartial returns null with no partial', () => {
      expect(tm.commitPartial()).toBeNull();
    });

    it('commitAsInterrupted adds ✂ marker', () => {
      tm.startPartial('model');
      tm.appendToPartial('I was saying');
      const result = tm.commitAsInterrupted();
      expect(result!.text).toBe('I was saying ✂');
      expect(result!.wasInterrupted).toBe(true);
      expect(result!.isPartial).toBe(false);
    });

    it('commitAsInterrupted returns null with no partial', () => {
      expect(tm.commitAsInterrupted()).toBeNull();
    });

    it('addCommitted adds directly to committed list', () => {
      tm.addCommitted({
        role: 'model',
        text: 'Tool result: file exists',
        timestamp: Date.now(),
        wasInterrupted: false,
      });
      expect(tm.committed).toHaveLength(1);
      expect(tm.committed[0]!.isPartial).toBe(false);
    });
  });

  describe('full transcript', () => {
    it('includes committed segments', () => {
      tm.startPartial('user');
      tm.appendToPartial('Hello');
      tm.commitPartial();
      expect(tm.full).toHaveLength(1);
    });

    it('includes current partial', () => {
      tm.startPartial('user');
      tm.appendToPartial('typing...');
      expect(tm.full).toHaveLength(1);
      expect(tm.full[0]!.isPartial).toBe(true);
    });

    it('includes both committed and partial', () => {
      tm.startPartial('user');
      tm.appendToPartial('Q1');
      tm.commitPartial();
      tm.startPartial('model');
      tm.appendToPartial('A1...');
      expect(tm.full).toHaveLength(2);
    });
  });

  describe('metrics', () => {
    it('turnCount counts user→model pairs', () => {
      tm.addCommitted({ role: 'user', text: 'Q1', timestamp: 1, wasInterrupted: false });
      tm.addCommitted({ role: 'model', text: 'A1', timestamp: 2, wasInterrupted: false });
      tm.addCommitted({ role: 'user', text: 'Q2', timestamp: 3, wasInterrupted: false });
      tm.addCommitted({ role: 'model', text: 'A2', timestamp: 4, wasInterrupted: false });
      expect(tm.turnCount).toBe(2);
    });

    it('turnCount handles model-only segments', () => {
      tm.addCommitted({ role: 'model', text: 'Greeting', timestamp: 1, wasInterrupted: false });
      expect(tm.turnCount).toBe(0);
    });

    it('interruptionCount reflects interrupted segments', () => {
      tm.startPartial('model');
      tm.appendToPartial('First');
      tm.commitAsInterrupted();
      tm.startPartial('model');
      tm.appendToPartial('Second');
      tm.commitPartial();
      tm.startPartial('model');
      tm.appendToPartial('Third');
      tm.commitAsInterrupted();
      expect(tm.interruptionCount).toBe(2);
    });
  });

  describe('getRecent', () => {
    it('returns last N segments', () => {
      for (let i = 0; i < 5; i++) {
        tm.addCommitted({ role: 'user', text: `msg${i}`, timestamp: i, wasInterrupted: false });
      }
      const recent = tm.getRecent(3);
      expect(recent).toHaveLength(3);
      expect(recent[0]!.text).toBe('msg2');
      expect(recent[2]!.text).toBe('msg4');
    });

    it('returns all if fewer than N exist', () => {
      tm.addCommitted({ role: 'user', text: 'only', timestamp: 1, wasInterrupted: false });
      const recent = tm.getRecent(10);
      expect(recent).toHaveLength(1);
    });
  });

  describe('toSummary', () => {
    it('formats committed segments as readable text', () => {
      tm.addCommitted({ role: 'user', text: 'How are you?', timestamp: 1, wasInterrupted: false });
      tm.addCommitted({ role: 'model', text: 'I am fine', timestamp: 2, wasInterrupted: false });
      const summary = tm.toSummary();
      expect(summary).toContain('User: How are you?');
      expect(summary).toContain('Assistant: I am fine');
    });

    it('marks interrupted segments', () => {
      tm.startPartial('model');
      tm.appendToPartial('I was');
      tm.commitAsInterrupted();
      const summary = tm.toSummary();
      expect(summary).toContain('(interrupted)');
    });

    it('respects maxSegments', () => {
      for (let i = 0; i < 10; i++) {
        tm.addCommitted({ role: 'user', text: `msg${i}`, timestamp: i, wasInterrupted: false });
      }
      const summary = tm.toSummary(3);
      expect(summary.split('\n')).toHaveLength(3);
    });
  });

  describe('reset', () => {
    it('clears all state', () => {
      tm.startPartial('user');
      tm.appendToPartial('Hello');
      tm.commitPartial();
      tm.startPartial('model');
      tm.appendToPartial('Hi');
      tm.reset();
      expect(tm.committed).toHaveLength(0);
      expect(tm.partial).toBeNull();
      expect(tm.length).toBe(0);
    });
  });
});

/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InterruptHandler } from './interruptHandler.js';
import { StateMachine } from './stateMachine.js';
import { TranscriptManager } from './transcriptManager.js';
import { VoiceEvent, VoiceState } from './types.js';

describe('InterruptHandler', () => {
  let sm: StateMachine;
  let tm: TranscriptManager;
  let ih: InterruptHandler;

  /** Helper: get state machine to SPEAKING */
  function goToSpeaking() {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.SPEECH_END);
    sm.transition(VoiceEvent.RESPONSE_START);
    expect(sm.state).toBe(VoiceState.SPEAKING);
  }

  /** Helper: get state machine to TOOL_EXECUTING */
  function goToToolExec() {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.SPEECH_END);
    sm.transition(VoiceEvent.TOOL_CALL);
    expect(sm.state).toBe(VoiceState.TOOL_EXECUTING);
  }

  beforeEach(() => {
    sm = new StateMachine();
    tm = new TranscriptManager();
    ih = new InterruptHandler(sm, tm);
  });

  describe('interrupt from SPEAKING', () => {
    it('transitions to INTERRUPTED then LISTENING', async () => {
      goToSpeaking();
      tm.startPartial('model');
      tm.appendToPartial('I was saying something');
      await ih.interrupt();
      expect(sm.state).toBe(VoiceState.LISTENING);
    });

    it('commits partial transcript with ✂ marker', async () => {
      goToSpeaking();
      tm.startPartial('model');
      tm.appendToPartial('Interrupted text');
      await ih.interrupt();
      expect(tm.committed).toHaveLength(1);
      expect(tm.committed[0]!.text).toContain('✂');
      expect(tm.committed[0]!.wasInterrupted).toBe(true);
    });

    it('increments interrupt count', async () => {
      goToSpeaking();
      await ih.interrupt();
      expect(ih.interruptCount).toBe(1);
    });

    it('calls playback stop callback', async () => {
      const stopFn = vi.fn().mockResolvedValue(undefined);
      ih.setPlaybackStopCallback(stopFn);
      goToSpeaking();
      await ih.interrupt();
      expect(stopFn).toHaveBeenCalledOnce();
    });

    it('returns latency in ms', async () => {
      goToSpeaking();
      const latency = await ih.interrupt();
      expect(latency).toBeGreaterThanOrEqual(0);
      expect(latency).toBeLessThan(1000); // should be < 100ms in practice
    });
  });

  describe('interrupt from TOOL_EXECUTING', () => {
    it('aborts active abort controllers', async () => {
      goToToolExec();
      const controller = new AbortController();
      ih.registerAbortController(controller);
      await ih.interrupt();
      expect(controller.signal.aborted).toBe(true);
    });

    it('clears active abort controllers after interrupt', async () => {
      goToToolExec();
      const controller = new AbortController();
      ih.registerAbortController(controller);
      await ih.interrupt();
      expect(ih.hasActiveOperations()).toBe(false);
    });
  });

  describe('interrupt from non-interruptible state', () => {
    it('returns 0 from IDLE', async () => {
      const latency = await ih.interrupt();
      expect(latency).toBe(0);
      expect(ih.interruptCount).toBe(0);
    });

    it('returns 0 from LISTENING', async () => {
      sm.transition(VoiceEvent.CONNECT);
      sm.transition(VoiceEvent.CONNECTED);
      const latency = await ih.interrupt();
      expect(latency).toBe(0);
    });
  });

  describe('multiple rapid interruptions', () => {
    it('handles rapid successive interrupts', async () => {
      goToSpeaking();
      await ih.interrupt();
      expect(sm.state).toBe(VoiceState.LISTENING);

      // User speaks and model responds again
      sm.transition(VoiceEvent.SPEECH_START);
      sm.transition(VoiceEvent.SPEECH_END);
      sm.transition(VoiceEvent.RESPONSE_START);
      tm.startPartial('model');
      tm.appendToPartial('Second response');

      await ih.interrupt();
      expect(ih.interruptCount).toBe(2);
      expect(tm.interruptionCount).toBe(1); // only the committed one
    });
  });

  describe('abort controller management', () => {
    it('registerAbortController returns signal', () => {
      const controller = new AbortController();
      const signal = ih.registerAbortController(controller);
      expect(signal).toBe(controller.signal);
      expect(ih.hasActiveOperations()).toBe(true);
    });

    it('unregisterAbortController removes controller', () => {
      const controller = new AbortController();
      ih.registerAbortController(controller);
      ih.unregisterAbortController(controller);
      expect(ih.hasActiveOperations()).toBe(false);
    });
  });

  describe('reset', () => {
    it('resets interrupt count and aborts active operations', async () => {
      goToSpeaking();
      const controller = new AbortController();
      ih.registerAbortController(controller);
      await ih.interrupt();
      ih.reset();
      expect(ih.interruptCount).toBe(0);
      expect(ih.lastInterruptTimestamp).toBe(0);
      expect(ih.hasActiveOperations()).toBe(false);
    });
  });
});

/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { StateMachine, resolve, validEventsFor, canTransition } from './stateMachine.js';
import { VoiceState, VoiceEvent } from './types.js';

// ─── Pure resolve() function tests ──────────────────────────

describe('resolve() — pure state transition function', () => {
  describe('happy path transitions', () => {
    it('IDLE + CONNECT → CONNECTING', () => {
      expect(resolve(VoiceState.IDLE, VoiceEvent.CONNECT)).toBe(VoiceState.CONNECTING);
    });

    it('CONNECTING + CONNECTED → LISTENING', () => {
      expect(resolve(VoiceState.CONNECTING, VoiceEvent.CONNECTED)).toBe(VoiceState.LISTENING);
    });

    it('LISTENING + SPEECH_START → SPEECH_DETECTED', () => {
      expect(resolve(VoiceState.LISTENING, VoiceEvent.SPEECH_START)).toBe(VoiceState.SPEECH_DETECTED);
    });

    it('SPEECH_DETECTED + SPEECH_END → PROCESSING', () => {
      expect(resolve(VoiceState.SPEECH_DETECTED, VoiceEvent.SPEECH_END)).toBe(VoiceState.PROCESSING);
    });

    it('PROCESSING + RESPONSE_START → SPEAKING', () => {
      expect(resolve(VoiceState.PROCESSING, VoiceEvent.RESPONSE_START)).toBe(VoiceState.SPEAKING);
    });

    it('SPEAKING + RESPONSE_END → LISTENING', () => {
      expect(resolve(VoiceState.SPEAKING, VoiceEvent.RESPONSE_END)).toBe(VoiceState.LISTENING);
    });
  });

  describe('tool execution transitions', () => {
    it('PROCESSING + TOOL_CALL → TOOL_EXECUTING', () => {
      expect(resolve(VoiceState.PROCESSING, VoiceEvent.TOOL_CALL)).toBe(VoiceState.TOOL_EXECUTING);
    });

    it('TOOL_EXECUTING + TOOL_CALL → TOOL_EXECUTING (parallel tools)', () => {
      expect(resolve(VoiceState.TOOL_EXECUTING, VoiceEvent.TOOL_CALL)).toBe(VoiceState.TOOL_EXECUTING);
    });

    it('TOOL_EXECUTING + TOOL_COMPLETE → PROCESSING', () => {
      expect(resolve(VoiceState.TOOL_EXECUTING, VoiceEvent.TOOL_COMPLETE)).toBe(VoiceState.PROCESSING);
    });

    it('TOOL_EXECUTING + RESPONSE_START → SPEAKING', () => {
      expect(resolve(VoiceState.TOOL_EXECUTING, VoiceEvent.RESPONSE_START)).toBe(VoiceState.SPEAKING);
    });
  });

  describe('barge-in (interruption) transitions', () => {
    it('SPEAKING + BARGE_IN → INTERRUPTED', () => {
      expect(resolve(VoiceState.SPEAKING, VoiceEvent.BARGE_IN)).toBe(VoiceState.INTERRUPTED);
    });

    it('TOOL_EXECUTING + BARGE_IN → INTERRUPTED', () => {
      expect(resolve(VoiceState.TOOL_EXECUTING, VoiceEvent.BARGE_IN)).toBe(VoiceState.INTERRUPTED);
    });

    it('PROCESSING + BARGE_IN → INTERRUPTED', () => {
      expect(resolve(VoiceState.PROCESSING, VoiceEvent.BARGE_IN)).toBe(VoiceState.INTERRUPTED);
    });

    it('INTERRUPTED + RESUME_LISTENING → LISTENING', () => {
      expect(resolve(VoiceState.INTERRUPTED, VoiceEvent.RESUME_LISTENING)).toBe(VoiceState.LISTENING);
    });

    it('LISTENING + BARGE_IN returns null (cannot barge in while listening)', () => {
      expect(resolve(VoiceState.LISTENING, VoiceEvent.BARGE_IN)).toBeNull();
    });
  });

  describe('error handling transitions', () => {
    it('CONNECTING + CONNECTION_FAILED → ERROR', () => {
      expect(resolve(VoiceState.CONNECTING, VoiceEvent.CONNECTION_FAILED)).toBe(VoiceState.ERROR);
    });

    const disconnectableStates = [
      VoiceState.LISTENING,
      VoiceState.SPEECH_DETECTED,
      VoiceState.PROCESSING,
      VoiceState.SPEAKING,
      VoiceState.TOOL_EXECUTING,
      VoiceState.INTERRUPTED,
    ];

    for (const state of disconnectableStates) {
      it(`${state} + DISCONNECTED → ERROR`, () => {
        expect(resolve(state, VoiceEvent.DISCONNECTED)).toBe(VoiceState.ERROR);
      });
    }

    const errorableStates = [
      VoiceState.LISTENING,
      VoiceState.SPEECH_DETECTED,
      VoiceState.PROCESSING,
      VoiceState.SPEAKING,
      VoiceState.TOOL_EXECUTING,
    ];

    for (const state of errorableStates) {
      it(`${state} + ERROR → ERROR`, () => {
        expect(resolve(state, VoiceEvent.ERROR)).toBe(VoiceState.ERROR);
      });
    }

    it('ERROR + RECONNECT → RECONNECTING', () => {
      expect(resolve(VoiceState.ERROR, VoiceEvent.RECONNECT)).toBe(VoiceState.RECONNECTING);
    });

    it('ERROR + DISCONNECT → IDLE', () => {
      expect(resolve(VoiceState.ERROR, VoiceEvent.DISCONNECT)).toBe(VoiceState.IDLE);
    });

    it('RECONNECTING + RECONNECTED → LISTENING', () => {
      expect(resolve(VoiceState.RECONNECTING, VoiceEvent.RECONNECTED)).toBe(VoiceState.LISTENING);
    });

    it('RECONNECTING + RECONNECT_FAILED → IDLE', () => {
      expect(resolve(VoiceState.RECONNECTING, VoiceEvent.RECONNECT_FAILED)).toBe(VoiceState.IDLE);
    });
  });

  describe('graceful disconnect from any active state', () => {
    const activeStates = [
      VoiceState.CONNECTING,
      VoiceState.LISTENING,
      VoiceState.SPEECH_DETECTED,
      VoiceState.PROCESSING,
      VoiceState.SPEAKING,
      VoiceState.TOOL_EXECUTING,
      VoiceState.INTERRUPTED,
      VoiceState.RECONNECTING,
    ];

    for (const state of activeStates) {
      it(`${state} + DISCONNECT → IDLE`, () => {
        expect(resolve(state, VoiceEvent.DISCONNECT)).toBe(VoiceState.IDLE);
      });
    }

    it('IDLE + DISCONNECT returns null', () => {
      expect(resolve(VoiceState.IDLE, VoiceEvent.DISCONNECT)).toBeNull();
    });
  });

  describe('invalid transitions return null', () => {
    it('IDLE + SPEECH_START returns null', () => {
      expect(resolve(VoiceState.IDLE, VoiceEvent.SPEECH_START)).toBeNull();
    });

    it('IDLE + RESPONSE_START returns null', () => {
      expect(resolve(VoiceState.IDLE, VoiceEvent.RESPONSE_START)).toBeNull();
    });

    it('LISTENING + TOOL_CALL returns null', () => {
      expect(resolve(VoiceState.LISTENING, VoiceEvent.TOOL_CALL)).toBeNull();
    });

    it('LISTENING + RESPONSE_END returns null', () => {
      expect(resolve(VoiceState.LISTENING, VoiceEvent.RESPONSE_END)).toBeNull();
    });

    it('SPEAKING + SPEECH_START returns null', () => {
      expect(resolve(VoiceState.SPEAKING, VoiceEvent.SPEECH_START)).toBeNull();
    });

    it('ERROR + SPEECH_START returns null', () => {
      expect(resolve(VoiceState.ERROR, VoiceEvent.SPEECH_START)).toBeNull();
    });

    it('IDLE + CONNECTED returns null', () => {
      expect(resolve(VoiceState.IDLE, VoiceEvent.CONNECTED)).toBeNull();
    });
  });
});

// ─── validEventsFor() ───────────────────────────────────────

describe('validEventsFor()', () => {
  it('IDLE has exactly one valid event: CONNECT', () => {
    expect(validEventsFor(VoiceState.IDLE)).toEqual([VoiceEvent.CONNECT]);
  });

  it('LISTENING has valid events: SPEECH_START, DISCONNECTED, ERROR, DISCONNECT', () => {
    const events = validEventsFor(VoiceState.LISTENING);
    expect(events).toContain(VoiceEvent.SPEECH_START);
    expect(events).toContain(VoiceEvent.DISCONNECT);
  });

  it('SPEAKING has valid events including BARGE_IN and RESPONSE_END', () => {
    const events = validEventsFor(VoiceState.SPEAKING);
    expect(events).toContain(VoiceEvent.BARGE_IN);
    expect(events).toContain(VoiceEvent.RESPONSE_END);
  });

  it('ERROR has valid events: RECONNECT, DISCONNECT', () => {
    const events = validEventsFor(VoiceState.ERROR);
    expect(events).toContain(VoiceEvent.RECONNECT);
    expect(events).toContain(VoiceEvent.DISCONNECT);
  });
});

// ─── canTransition() ────────────────────────────────────────

describe('canTransition()', () => {
  it('returns true for valid transition', () => {
    expect(canTransition(VoiceState.IDLE, VoiceEvent.CONNECT)).toBe(true);
  });

  it('returns false for invalid transition', () => {
    expect(canTransition(VoiceState.IDLE, VoiceEvent.SPEECH_START)).toBe(false);
  });
});

// ─── StateMachine class ─────────────────────────────────────

describe('StateMachine class', () => {
  let sm: StateMachine;

  beforeEach(() => {
    sm = new StateMachine();
  });

  it('starts in IDLE state', () => {
    expect(sm.state).toBe(VoiceState.IDLE);
  });

  it('transitions through happy path', () => {
    expect(sm.transition(VoiceEvent.CONNECT)).toBe(VoiceState.CONNECTING);
    expect(sm.transition(VoiceEvent.CONNECTED)).toBe(VoiceState.LISTENING);
    expect(sm.transition(VoiceEvent.SPEECH_START)).toBe(VoiceState.SPEECH_DETECTED);
    expect(sm.transition(VoiceEvent.SPEECH_END)).toBe(VoiceState.PROCESSING);
    expect(sm.transition(VoiceEvent.RESPONSE_START)).toBe(VoiceState.SPEAKING);
    expect(sm.transition(VoiceEvent.RESPONSE_END)).toBe(VoiceState.LISTENING);
  });

  it('returns null for invalid transition (does not change state)', () => {
    expect(sm.state).toBe(VoiceState.IDLE);
    const result = sm.transition(VoiceEvent.SPEECH_START);
    expect(result).toBeNull();
    expect(sm.state).toBe(VoiceState.IDLE);
  });

  it('tracks transition history', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    expect(sm.history).toHaveLength(2);
    expect(sm.history[0]!.from).toBe(VoiceState.IDLE);
    expect(sm.history[0]!.to).toBe(VoiceState.CONNECTING);
    expect(sm.history[1]!.from).toBe(VoiceState.CONNECTING);
    expect(sm.history[1]!.to).toBe(VoiceState.LISTENING);
  });

  it('notifies listeners on transition', () => {
    const transitions: Array<{ from: VoiceState; to: VoiceState; event: VoiceEvent }> = [];
    sm.onTransition((from, to, event) => {
      transitions.push({ from, to, event });
    });

    sm.transition(VoiceEvent.CONNECT);
    expect(transitions).toHaveLength(1);
    expect(transitions[0]!.from).toBe(VoiceState.IDLE);
    expect(transitions[0]!.to).toBe(VoiceState.CONNECTING);
    expect(transitions[0]!.event).toBe(VoiceEvent.CONNECT);
  });

  it('does not notify listeners on invalid transition', () => {
    const transitions: unknown[] = [];
    sm.onTransition(() => transitions.push(1));
    sm.transition(VoiceEvent.SPEECH_START); // invalid from IDLE
    expect(transitions).toHaveLength(0);
  });

  it('unsubscribe works', () => {
    const transitions: unknown[] = [];
    const unsub = sm.onTransition(() => transitions.push(1));
    sm.transition(VoiceEvent.CONNECT);
    expect(transitions).toHaveLength(1);
    unsub();
    sm.transition(VoiceEvent.CONNECTED);
    expect(transitions).toHaveLength(1); // no new notification
  });

  it('reset clears state and history', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.reset();
    expect(sm.state).toBe(VoiceState.IDLE);
    expect(sm.history).toHaveLength(0);
  });

  it('handles full barge-in flow', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.SPEECH_END);
    sm.transition(VoiceEvent.RESPONSE_START);
    expect(sm.state).toBe(VoiceState.SPEAKING);

    // Barge-in
    sm.transition(VoiceEvent.BARGE_IN);
    expect(sm.state).toBe(VoiceState.INTERRUPTED);

    sm.transition(VoiceEvent.RESUME_LISTENING);
    expect(sm.state).toBe(VoiceState.LISTENING);
  });

  it('handles tool execution flow', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.SPEECH_END);
    expect(sm.state).toBe(VoiceState.PROCESSING);

    sm.transition(VoiceEvent.TOOL_CALL);
    expect(sm.state).toBe(VoiceState.TOOL_EXECUTING);

    sm.transition(VoiceEvent.TOOL_COMPLETE);
    expect(sm.state).toBe(VoiceState.PROCESSING);

    sm.transition(VoiceEvent.RESPONSE_START);
    expect(sm.state).toBe(VoiceState.SPEAKING);
  });

  it('handles parallel tool calls', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.SPEECH_END);
    sm.transition(VoiceEvent.TOOL_CALL);
    expect(sm.state).toBe(VoiceState.TOOL_EXECUTING);

    // Another tool call while executing
    sm.transition(VoiceEvent.TOOL_CALL);
    expect(sm.state).toBe(VoiceState.TOOL_EXECUTING);
  });

  it('handles error recovery flow', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.DISCONNECTED);
    expect(sm.state).toBe(VoiceState.ERROR);

    sm.transition(VoiceEvent.RECONNECT);
    expect(sm.state).toBe(VoiceState.RECONNECTING);

    sm.transition(VoiceEvent.RECONNECTED);
    expect(sm.state).toBe(VoiceState.LISTENING);
  });

  it('handles failed reconnection', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.ERROR);
    sm.transition(VoiceEvent.RECONNECT);
    sm.transition(VoiceEvent.RECONNECT_FAILED);
    expect(sm.state).toBe(VoiceState.IDLE);
  });

  it('handles mid-tool barge-in', () => {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.SPEECH_END);
    sm.transition(VoiceEvent.TOOL_CALL);
    expect(sm.state).toBe(VoiceState.TOOL_EXECUTING);

    sm.transition(VoiceEvent.BARGE_IN);
    expect(sm.state).toBe(VoiceState.INTERRUPTED);
  });
});

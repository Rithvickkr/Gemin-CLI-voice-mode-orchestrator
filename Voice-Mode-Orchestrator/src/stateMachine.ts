/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { VoiceState, VoiceEvent } from './types.js';

/**
 * A single row in the transition table.
 * `null` target means the transition is explicitly invalid.
 */
interface TransitionRule {
  from: VoiceState;
  event: VoiceEvent;
  to: VoiceState | null;
}

/**
 * The complete transition table for the voice orchestration FSM.
 *
 * Design properties (matching Krish's but with more states):
 * - resolve() is a **pure function**: (state, event) → nextState | null
 * - BARGE_IN is valid from SPEAKING and TOOL_EXECUTING
 * - DISCONNECT is valid from ANY non-IDLE state
 * - TOOL_CALL from TOOL_EXECUTING is a valid self-transition (parallel tools)
 * - Invalid transitions return null (silently ignored in real-time systems)
 * - ERROR can transition to RECONNECTING for auto-recovery
 */
const TRANSITION_TABLE: TransitionRule[] = [
  // ─── Happy path ───────────────────────────────────────────────
  { from: VoiceState.IDLE,             event: VoiceEvent.CONNECT,           to: VoiceState.CONNECTING },
  { from: VoiceState.CONNECTING,       event: VoiceEvent.CONNECTED,         to: VoiceState.LISTENING },
  { from: VoiceState.CONNECTING,       event: VoiceEvent.CONNECTION_FAILED, to: VoiceState.ERROR },
  { from: VoiceState.LISTENING,        event: VoiceEvent.SPEECH_START,      to: VoiceState.SPEECH_DETECTED },
  { from: VoiceState.SPEECH_DETECTED,  event: VoiceEvent.SPEECH_END,        to: VoiceState.PROCESSING },
  { from: VoiceState.PROCESSING,       event: VoiceEvent.RESPONSE_START,    to: VoiceState.SPEAKING },
  { from: VoiceState.PROCESSING,       event: VoiceEvent.TOOL_CALL,         to: VoiceState.TOOL_EXECUTING },
  { from: VoiceState.SPEAKING,         event: VoiceEvent.RESPONSE_END,      to: VoiceState.LISTENING },

  // ─── Tool execution ───────────────────────────────────────────
  { from: VoiceState.TOOL_EXECUTING,   event: VoiceEvent.TOOL_CALL,         to: VoiceState.TOOL_EXECUTING },  // parallel tools
  { from: VoiceState.TOOL_EXECUTING,   event: VoiceEvent.TOOL_COMPLETE,     to: VoiceState.PROCESSING },
  { from: VoiceState.TOOL_EXECUTING,   event: VoiceEvent.RESPONSE_START,    to: VoiceState.SPEAKING },

  // ─── Barge-in (interruption) ──────────────────────────────────
  { from: VoiceState.SPEAKING,         event: VoiceEvent.BARGE_IN,          to: VoiceState.INTERRUPTED },
  { from: VoiceState.TOOL_EXECUTING,   event: VoiceEvent.BARGE_IN,          to: VoiceState.INTERRUPTED },
  { from: VoiceState.PROCESSING,       event: VoiceEvent.BARGE_IN,          to: VoiceState.INTERRUPTED },
  { from: VoiceState.INTERRUPTED,      event: VoiceEvent.RESUME_LISTENING,  to: VoiceState.LISTENING },

  // ─── Error handling & recovery ────────────────────────────────
  { from: VoiceState.LISTENING,        event: VoiceEvent.DISCONNECTED,      to: VoiceState.ERROR },
  { from: VoiceState.SPEECH_DETECTED,  event: VoiceEvent.DISCONNECTED,      to: VoiceState.ERROR },
  { from: VoiceState.PROCESSING,       event: VoiceEvent.DISCONNECTED,      to: VoiceState.ERROR },
  { from: VoiceState.SPEAKING,         event: VoiceEvent.DISCONNECTED,      to: VoiceState.ERROR },
  { from: VoiceState.TOOL_EXECUTING,   event: VoiceEvent.DISCONNECTED,      to: VoiceState.ERROR },
  { from: VoiceState.INTERRUPTED,      event: VoiceEvent.DISCONNECTED,      to: VoiceState.ERROR },

  { from: VoiceState.LISTENING,        event: VoiceEvent.ERROR,             to: VoiceState.ERROR },
  { from: VoiceState.SPEECH_DETECTED,  event: VoiceEvent.ERROR,             to: VoiceState.ERROR },
  { from: VoiceState.PROCESSING,       event: VoiceEvent.ERROR,             to: VoiceState.ERROR },
  { from: VoiceState.SPEAKING,         event: VoiceEvent.ERROR,             to: VoiceState.ERROR },
  { from: VoiceState.TOOL_EXECUTING,   event: VoiceEvent.ERROR,             to: VoiceState.ERROR },

  { from: VoiceState.ERROR,            event: VoiceEvent.RECONNECT,         to: VoiceState.RECONNECTING },
  { from: VoiceState.ERROR,            event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.RECONNECTING,     event: VoiceEvent.RECONNECTED,       to: VoiceState.LISTENING },
  { from: VoiceState.RECONNECTING,     event: VoiceEvent.RECONNECT_FAILED,  to: VoiceState.IDLE },

  // ─── Graceful disconnect (from any active state) ──────────────
  { from: VoiceState.CONNECTING,       event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.LISTENING,        event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.SPEECH_DETECTED,  event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.PROCESSING,       event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.SPEAKING,         event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.TOOL_EXECUTING,   event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.INTERRUPTED,      event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
  { from: VoiceState.RECONNECTING,     event: VoiceEvent.DISCONNECT,        to: VoiceState.IDLE },
];

// Build lookup map for O(1) resolution
const transitionMap = new Map<string, VoiceState | null>();
for (const rule of TRANSITION_TABLE) {
  transitionMap.set(`${rule.from}:${rule.event}`, rule.to);
}

/**
 * Pure function: resolves the next state given current state and event.
 *
 * Returns the new state, or `null` if the transition is invalid.
 * A real-time system must never throw on stale events from concurrent
 * streams — returning null lets the caller decide how to handle it.
 */
export function resolve(
  current: VoiceState,
  event: VoiceEvent,
): VoiceState | null {
  return transitionMap.get(`${current}:${event}`) ?? null;
}

/**
 * Get all valid events for a given state.
 * Useful for UI (showing available actions) and testing.
 */
export function validEventsFor(state: VoiceState): VoiceEvent[] {
  const events: VoiceEvent[] = [];
  for (const rule of TRANSITION_TABLE) {
    if (rule.from === state && rule.to !== null) {
      events.push(rule.event);
    }
  }
  return events;
}

/**
 * Check if a transition is valid without executing it.
 */
export function canTransition(
  current: VoiceState,
  event: VoiceEvent,
): boolean {
  return resolve(current, event) !== null;
}

/**
 * StateMachine class — wraps the pure resolve function with
 * event emission and transition history tracking.
 */
export class StateMachine {
  private _state: VoiceState = VoiceState.IDLE;
  private _history: Array<{
    from: VoiceState;
    event: VoiceEvent;
    to: VoiceState;
    timestamp: number;
  }> = [];
  private _listeners: Array<
    (from: VoiceState, to: VoiceState, event: VoiceEvent) => void
  > = [];

  get state(): VoiceState {
    return this._state;
  }

  get history() {
    return [...this._history];
  }

  /**
   * Attempt a state transition. Returns the new state if valid,
   * or null if the transition was rejected.
   */
  transition(event: VoiceEvent): VoiceState | null {
    const next = resolve(this._state, event);
    if (next === null) {
      return null;
    }
    const prev = this._state;
    this._state = next;
    this._history.push({
      from: prev,
      event,
      to: next,
      timestamp: Date.now(),
    });
    for (const listener of this._listeners) {
      listener(prev, next, event);
    }
    return next;
  }

  /**
   * Register a listener for state transitions.
   * Returns an unsubscribe function.
   */
  onTransition(
    listener: (from: VoiceState, to: VoiceState, event: VoiceEvent) => void,
  ): () => void {
    this._listeners.push(listener);
    return () => {
      this._listeners = this._listeners.filter((l) => l !== listener);
    };
  }

  /**
   * Reset to IDLE state and clear history.
   */
  reset(): void {
    this._state = VoiceState.IDLE;
    this._history = [];
  }
}

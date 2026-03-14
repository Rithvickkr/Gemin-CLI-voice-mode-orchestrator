/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { StateMachine } from './stateMachine.js';
import { TranscriptManager } from './transcriptManager.js';
import { VoiceEvent } from './types.js';

/**
 * Handles barge-in (interruption) coordination.
 *
 * When the user speaks while the model is outputting audio or executing
 * a tool, the interrupt handler:
 *
 * 1. Stops audio playback immediately
 * 2. Aborts in-flight tool executions via AbortController
 * 3. Commits the partial model response with ✂ marker
 * 4. Transitions state machine to INTERRUPTED → LISTENING
 * 5. Emits metrics (interrupt count, latency)
 */
export class InterruptHandler {
  private _interruptCount = 0;
  private _lastInterruptTimestamp = 0;
  private _activeAbortControllers: Set<AbortController> = new Set();
  private _playbackStopCallback: (() => Promise<void>) | null = null;

  constructor(
    private readonly stateMachine: StateMachine,
    private readonly transcriptManager: TranscriptManager,
  ) {}

  /** Total number of interruptions in this session */
  get interruptCount(): number {
    return this._interruptCount;
  }

  /** Timestamp of the last interruption */
  get lastInterruptTimestamp(): number {
    return this._lastInterruptTimestamp;
  }

  /**
   * Register a callback to stop audio playback.
   * Called by the audio driver when playback is active.
   */
  setPlaybackStopCallback(callback: () => Promise<void>): void {
    this._playbackStopCallback = callback;
  }

  /**
   * Register an AbortController for an in-flight operation.
   * Returns the signal that should be passed to the operation.
   */
  registerAbortController(controller: AbortController): AbortSignal {
    this._activeAbortControllers.add(controller);
    return controller.signal;
  }

  /**
   * Unregister an AbortController after operation completes.
   */
  unregisterAbortController(controller: AbortController): void {
    this._activeAbortControllers.delete(controller);
  }

  /**
   * Execute a barge-in interruption.
   *
   * This is the critical path — must complete in < 100ms to feel responsive.
   *
   * Returns the time taken in ms for the interrupt to complete.
   */
  async interrupt(): Promise<number> {
    const startTime = Date.now();

    // 1. Transition state machine
    const result = this.stateMachine.transition(VoiceEvent.BARGE_IN);
    if (result === null) {
      // Not in an interruptible state — ignore
      return 0;
    }

    this._interruptCount++;
    this._lastInterruptTimestamp = startTime;

    // 2. Stop audio playback (fire-and-forget for speed)
    const playbackPromise = this._playbackStopCallback?.() ?? Promise.resolve();

    // 3. Abort all in-flight operations
    for (const controller of this._activeAbortControllers) {
      controller.abort(new Error('Barge-in: user interrupted'));
    }
    this._activeAbortControllers.clear();

    // 4. Commit partial transcript with interrupt marker
    this.transcriptManager.commitAsInterrupted();

    // 5. Wait for playback stop (should be < 50ms)
    await playbackPromise;

    // 6. Resume listening
    this.stateMachine.transition(VoiceEvent.RESUME_LISTENING);

    return Date.now() - startTime;
  }

  /**
   * Check if any abort controllers are currently active.
   */
  hasActiveOperations(): boolean {
    return this._activeAbortControllers.size > 0;
  }

  /**
   * Reset the interrupt handler state.
   */
  reset(): void {
    this._interruptCount = 0;
    this._lastInterruptTimestamp = 0;
    for (const controller of this._activeAbortControllers) {
      controller.abort(new Error('Session reset'));
    }
    this._activeAbortControllers.clear();
    this._playbackStopCallback = null;
  }
}

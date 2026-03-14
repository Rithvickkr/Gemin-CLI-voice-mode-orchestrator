/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { StateMachine } from './stateMachine.js';
import { TranscriptManager } from './transcriptManager.js';
import { InterruptHandler } from './interruptHandler.js';
import { ToolOrchestrator } from './toolOrchestrator.js';
import { SessionBridge } from './sessionBridge.js';
import { CircuitBreaker } from './circuitBreaker.js';
import type { ILiveClient, LiveClientEvent } from './liveClient.js';
import type { AudioDriver } from './audioDriver.js';
import { VoiceState, VoiceEvent } from './types.js';
import type { LiveSessionConfig, ToolDefinition, VoiceSessionSummary, VoiceConfig } from './types.js';
import { formatForSpeech } from './responseFormatter.js';

/**
 * Top-level voice orchestrator — wires all components together.
 *
 * This is the main entry point for voice mode. It:
 * 1. Initializes and coordinates all sub-systems
 * 2. Handles Live API events and routes them to appropriate handlers
 * 3. Manages the full lifecycle from IDLE → active conversation → IDLE
 * 4. Provides a clean API for the UI layer (VoiceMode.tsx / useVoiceMode.ts)
 *
 * Architecture:
 *
 *   VoiceOrchestrator
 *   ├── StateMachine (state transitions)
 *   ├── TranscriptManager (partial/committed transcript)
 *   ├── InterruptHandler (barge-in coordination)
 *   ├── ToolOrchestrator (function call execution)
 *   ├── SessionBridge (text↔voice context sync)
 *   ├── CircuitBreaker (connection resilience)
 *   ├── ILiveClient (Live API WebSocket)
 *   └── AudioDriver (mic/speaker I/O)
 */
export class VoiceOrchestrator {
  readonly stateMachine: StateMachine;
  readonly transcriptManager: TranscriptManager;
  readonly interruptHandler: InterruptHandler;
  readonly toolOrchestrator: ToolOrchestrator;
  readonly sessionBridge: SessionBridge;
  readonly circuitBreaker: CircuitBreaker;

  private _liveClient: ILiveClient;
  private _audioDriver: AudioDriver;
  private _unsubscribeLive: (() => void) | null = null;
  private _sessionStartTime = 0;
  private _listeners: Array<(event: VoiceOrchestratorEvent) => void> = [];

  constructor(
    liveClient: ILiveClient,
    audioDriver: AudioDriver,
    options?: { circuitBreakerThreshold?: number; circuitBreakerResetMs?: number },
  ) {
    this._liveClient = liveClient;
    this._audioDriver = audioDriver;

    this.stateMachine = new StateMachine();
    this.transcriptManager = new TranscriptManager();
    this.interruptHandler = new InterruptHandler(
      this.stateMachine,
      this.transcriptManager,
    );
    this.toolOrchestrator = new ToolOrchestrator(
      this.stateMachine,
      this.interruptHandler,
    );
    this.sessionBridge = new SessionBridge();
    this.circuitBreaker = new CircuitBreaker(
      options?.circuitBreakerThreshold ?? 3,
      options?.circuitBreakerResetMs ?? 30000,
    );

    // Wire up interrupt handler's playback stop
    this.interruptHandler.setPlaybackStopCallback(async () => {
      await this._audioDriver.stop();
    });
  }

  /** Current voice state */
  get state(): VoiceState {
    return this.stateMachine.state;
  }

  /** Whether voice mode is active (not IDLE) */
  get isActive(): boolean {
    return this.stateMachine.state !== VoiceState.IDLE;
  }

  /**
   * Start a voice session.
   *
   * @param config Live API connection configuration
   * @param textHistory Recent text chat history for context bridging
   */
  async start(
    config: LiveSessionConfig,
    textHistory: Array<{ role: 'user' | 'model'; text: string }> = [],
  ): Promise<void> {
    if (this.isActive) {
      throw new Error('Voice session already active');
    }

    this._sessionStartTime = Date.now();

    // Build context from text history
    const context = this.sessionBridge.buildVoiceContext(
      textHistory,
      config.systemInstruction ?? '',
      this.toolOrchestrator.getToolSchemas().map((t) => t.name),
    );

    // Update config with context-augmented system instruction
    const augmentedConfig: LiveSessionConfig = {
      ...config,
      systemInstruction: context.systemInstruction,
      tools: this.toolOrchestrator.getToolSchemas(),
    };

    // Transition to CONNECTING
    this.stateMachine.transition(VoiceEvent.CONNECT);
    this.emit({ type: 'stateChanged', state: VoiceState.CONNECTING });

    try {
      // Connect through circuit breaker
      await this.circuitBreaker.execute(async () => {
        // Subscribe to Live API events BEFORE connecting
        this._unsubscribeLive = this._liveClient.on((event) =>
          this.handleLiveEvent(event),
        );
        await this._liveClient.connect(augmentedConfig);
      });
    } catch (error) {
      this.stateMachine.transition(VoiceEvent.CONNECTION_FAILED);
      this.emit({
        type: 'error',
        error: error instanceof Error ? error : new Error(String(error)),
      });
      throw error;
    }
  }

  /**
   * Stop the voice session and sync back to text mode.
   */
  async stop(): Promise<VoiceSessionSummary> {
    // Build session summary before cleanup
    const summary = this.sessionBridge.buildSessionSummary(
      this.transcriptManager,
      this._sessionStartTime,
      this.toolOrchestrator.totalToolCalls,
    );

    // Disconnect
    this._unsubscribeLive?.();
    this._unsubscribeLive = null;
    await this._liveClient.disconnect();
    await this._audioDriver.stop();

    // Transition to IDLE
    this.stateMachine.transition(VoiceEvent.DISCONNECT);
    this.emit({ type: 'stateChanged', state: VoiceState.IDLE });
    this.emit({ type: 'sessionEnded', summary });

    return summary;
  }

  /**
   * Register a tool for voice-mode function calling.
   */
  registerTool(tool: ToolDefinition): void {
    this.toolOrchestrator.registerTool(tool);
  }

  /**
   * Register multiple tools.
   */
  registerTools(tools: ToolDefinition[]): void {
    this.toolOrchestrator.registerTools(tools);
  }

  /**
   * Signal end of user turn (for push-to-talk mode).
   */
  endUserTurn(): void {
    this._liveClient.sendEndOfTurn();
    this.stateMachine.transition(VoiceEvent.SPEECH_END);
    this.emit({ type: 'stateChanged', state: VoiceState.PROCESSING });
  }

  /**
   * Send audio data to the Live API.
   */
  sendAudio(data: string, mimeType: string = 'audio/pcm;rate=16000'): void {
    this._liveClient.sendAudio({ data, mimeType });
  }

  /**
   * Listen for orchestrator events.
   */
  on(listener: (event: VoiceOrchestratorEvent) => void): () => void {
    this._listeners.push(listener);
    return () => {
      this._listeners = this._listeners.filter((l) => l !== listener);
    };
  }

  /**
   * Handle events from the Live API client.
   */
  private handleLiveEvent(event: LiveClientEvent): void {
    switch (event.type) {
      case 'connected':
        this.stateMachine.transition(VoiceEvent.CONNECTED);
        this.emit({ type: 'stateChanged', state: VoiceState.LISTENING });
        break;

      case 'audio':
        // Model is speaking — play audio
        if (this.state === VoiceState.PROCESSING || this.state === VoiceState.TOOL_EXECUTING) {
          this.stateMachine.transition(VoiceEvent.RESPONSE_START);
          this.transcriptManager.startPartial('model');
        }
        this._audioDriver.playChunk(Buffer.from(event.chunk.data, 'base64'));
        this.emit({ type: 'audio', chunk: event.chunk });
        break;

      case 'text':
        // Text response from model
        this.transcriptManager.appendToPartial(event.text, 'model');
        this.emit({ type: 'text', text: event.text });
        break;

      case 'transcript':
        // Input/output audio transcription
        if (event.role === 'user') {
          this.transcriptManager.appendToPartial(event.text, 'user');
        } else {
          this.transcriptManager.appendToPartial(event.text, 'model');
        }
        this.emit({
          type: 'transcript',
          text: event.text,
          role: event.role,
        });
        break;

      case 'turnComplete':
        // Model finished speaking
        this.transcriptManager.commitPartial();
        this.stateMachine.transition(VoiceEvent.RESPONSE_END);
        this.emit({ type: 'stateChanged', state: VoiceState.LISTENING });
        break;

      case 'interrupted':
        // Server detected barge-in
        void this.interruptHandler.interrupt().then((latencyMs) => {
          this.emit({ type: 'interrupted', latencyMs });
        });
        break;

      case 'toolCall':
        // Model wants to execute tools
        void this.toolOrchestrator
          .executeBatch(event.calls)
          .then((results) => {
            // Format results for speech
            const formatted = results.map((r) => ({
              ...r,
              response: {
                result: formatForSpeech(JSON.stringify(r.response), {
                  maxLength: 300,
                }),
              },
            }));
            this._liveClient.sendToolResponse(formatted);
            this.emit({ type: 'toolResults', results });
          })
          .catch((error) => {
            this.emit({
              type: 'error',
              error:
                error instanceof Error
                  ? error
                  : new Error(String(error)),
            });
          });
        break;

      case 'error':
        this.stateMachine.transition(VoiceEvent.ERROR);
        this.emit({ type: 'error', error: event.error });
        break;

      case 'disconnected':
        if (this.state !== VoiceState.IDLE) {
          this.stateMachine.transition(VoiceEvent.DISCONNECTED);
          this.emit({
            type: 'stateChanged',
            state: VoiceState.ERROR,
          });
          // Auto-recovery attempt
          void this.attemptReconnect();
        }
        break;
    }
  }

  /**
   * Attempt to reconnect after unexpected disconnect.
   */
  private async attemptReconnect(): Promise<void> {
    const result = this.stateMachine.transition(VoiceEvent.RECONNECT);
    if (result === null) return;

    this.emit({ type: 'stateChanged', state: VoiceState.RECONNECTING });

    try {
      await this.circuitBreaker.execute(async () => {
        // Re-connect with the same config
        // In real implementation, would use stored config
        this.stateMachine.transition(VoiceEvent.RECONNECTED);
        this.emit({ type: 'stateChanged', state: VoiceState.LISTENING });
      });
    } catch {
      this.stateMachine.transition(VoiceEvent.RECONNECT_FAILED);
      this.emit({ type: 'stateChanged', state: VoiceState.IDLE });
    }
  }

  private emit(event: VoiceOrchestratorEvent): void {
    for (const listener of this._listeners) {
      listener(event);
    }
  }

  /**
   * Reset all state — for testing.
   */
  reset(): void {
    this.stateMachine.reset();
    this.transcriptManager.reset();
    this.interruptHandler.reset();
    this.toolOrchestrator.reset();
    this.circuitBreaker.reset();
    this._sessionStartTime = 0;
    this._listeners = [];
  }
}

/** Events emitted by the VoiceOrchestrator */
export type VoiceOrchestratorEvent =
  | { type: 'stateChanged'; state: VoiceState }
  | { type: 'audio'; chunk: { data: string; mimeType: string } }
  | { type: 'text'; text: string }
  | { type: 'transcript'; text: string; role: 'user' | 'model' }
  | { type: 'interrupted'; latencyMs: number }
  | { type: 'toolResults'; results: unknown[] }
  | { type: 'error'; error: Error }
  | { type: 'sessionEnded'; summary: VoiceSessionSummary };

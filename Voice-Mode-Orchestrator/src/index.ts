/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// ─── Core Types ─────────────────────────────────────────────
export { VoiceState, VoiceEvent, CircuitState } from './types.js';
export type {
  AudioDeviceInfo,
  AudioCaptureConfig,
  AudioPlaybackConfig,
  AudioDriverCapabilities,
  TranscriptSegment,
  LiveFunctionCall,
  ToolResult,
  ToolDefinition,
  VoiceSessionSummary,
  ConversationContext,
  VoiceConfig,
  AudioChunk,
  LiveSessionConfig,
  ServerContentEvent,
  ServerToolCallEvent,
} from './types.js';

// ─── State Machine ──────────────────────────────────────────
export { StateMachine, resolve, validEventsFor, canTransition } from './stateMachine.js';

// ─── Transcript Management ──────────────────────────────────
export { TranscriptManager } from './transcriptManager.js';

// ─── Interruption Handling ──────────────────────────────────
export { InterruptHandler } from './interruptHandler.js';

// ─── Tool Orchestration ─────────────────────────────────────
export { ToolOrchestrator } from './toolOrchestrator.js';

// ─── Live API Client ────────────────────────────────────────
export type { ILiveClient, LiveClientEvent } from './liveClient.js';
export { GeminiLiveClient, MockLiveClient } from './liveClient.js';

// ─── Audio Driver ───────────────────────────────────────────
export type { AudioDriver } from './audioDriver.js';
export { MockAudioDriver } from './audioDriver.js';

// ─── Session Bridge ─────────────────────────────────────────
export { SessionBridge } from './sessionBridge.js';

// ─── Circuit Breaker ────────────────────────────────────────
export { CircuitBreaker, CircuitOpenError } from './circuitBreaker.js';

// ─── Response Formatting ────────────────────────────────────
export { formatForSpeech } from './responseFormatter.js';

// ─── Voice Orchestrator (top-level) ─────────────────────────
export { VoiceOrchestrator } from './voiceOrchestrator.js';
export type { VoiceOrchestratorEvent } from './voiceOrchestrator.js';

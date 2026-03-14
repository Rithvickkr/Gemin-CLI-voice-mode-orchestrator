/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// ─── Voice State Machine ────────────────────────────────────────────────────

/**
 * All possible states in the voice orchestration FSM.
 *
 * 9 states (vs Krish's 4) — we model CONNECTING, INTERRUPTED,
 * RECONNECTING, and ERROR as first-class states because real-world
 * voice sessions spend significant time in these states and need
 * explicit transition rules.
 */
export enum VoiceState {
  /** Voice mode not active */
  IDLE = 'IDLE',
  /** WebSocket handshake in progress */
  CONNECTING = 'CONNECTING',
  /** Mic open, waiting for user speech */
  LISTENING = 'LISTENING',
  /** Server-side VAD detected speech, audio streaming to model */
  SPEECH_DETECTED = 'SPEECH_DETECTED',
  /** User finished speaking, model is generating response */
  PROCESSING = 'PROCESSING',
  /** Model audio response is being played back */
  SPEAKING = 'SPEAKING',
  /** User barged in while model was speaking */
  INTERRUPTED = 'INTERRUPTED',
  /** Tool function call in progress */
  TOOL_EXECUTING = 'TOOL_EXECUTING',
  /** Auto-recovering from WebSocket disconnect */
  RECONNECTING = 'RECONNECTING',
  /** Recoverable error — can retry or degrade */
  ERROR = 'ERROR',
}

/**
 * Events that trigger state transitions.
 */
export enum VoiceEvent {
  /** User (or system) requests voice connection */
  CONNECT = 'CONNECT',
  /** WebSocket handshake completed */
  CONNECTED = 'CONNECTED',
  /** WebSocket connection failed */
  CONNECTION_FAILED = 'CONNECTION_FAILED',
  /** Server-side VAD detected speech start */
  SPEECH_START = 'SPEECH_START',
  /** Server-side VAD detected speech end (turn complete) */
  SPEECH_END = 'SPEECH_END',
  /** Model started streaming response */
  RESPONSE_START = 'RESPONSE_START',
  /** Model finished streaming response */
  RESPONSE_END = 'RESPONSE_END',
  /** Model requested a tool/function call */
  TOOL_CALL = 'TOOL_CALL',
  /** Tool execution completed */
  TOOL_COMPLETE = 'TOOL_COMPLETE',
  /** User spoke while model was speaking (barge-in) */
  BARGE_IN = 'BARGE_IN',
  /** Resume listening after interruption handling */
  RESUME_LISTENING = 'RESUME_LISTENING',
  /** WebSocket disconnected unexpectedly */
  DISCONNECTED = 'DISCONNECTED',
  /** Auto-recovery attempt starting */
  RECONNECT = 'RECONNECT',
  /** Reconnection succeeded */
  RECONNECTED = 'RECONNECTED',
  /** Reconnection failed after retries */
  RECONNECT_FAILED = 'RECONNECT_FAILED',
  /** Recoverable error occurred */
  ERROR = 'ERROR',
  /** Error recovery succeeded */
  RECOVER = 'RECOVER',
  /** User requested voice mode stop */
  DISCONNECT = 'DISCONNECT',
}

// ─── Audio Driver ───────────────────────────────────────────────────────────

/** Information about an available audio device */
export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
  isInput: boolean;
  sampleRate: number;
}

/** Configuration for audio capture */
export interface AudioCaptureConfig {
  sampleRate: number;
  channels: number;
  bitDepth: number;
  deviceId?: string;
}

/** Configuration for audio playback */
export interface AudioPlaybackConfig {
  sampleRate: number;
  channels: number;
  bitDepth: number;
  deviceId?: string;
}

/** Capability flags for an audio driver */
export interface AudioDriverCapabilities {
  supportsDeviceSelection: boolean;
  supportsEchoCancellation: boolean;
  maxSampleRate: number;
  latencyClass: 'low' | 'medium' | 'high';
}

// ─── Transcript ─────────────────────────────────────────────────────────────

/** Represents one segment of a voice transcript */
export interface TranscriptSegment {
  /** Who said it */
  role: 'user' | 'model';
  /** The text content */
  text: string;
  /** Timestamp in ms */
  timestamp: number;
  /** Whether this was committed (turn-complete) or is still partial */
  isPartial: boolean;
  /** If this was truncated by barge-in, this is true */
  wasInterrupted: boolean;
}

// ─── Tool Execution ─────────────────────────────────────────────────────────

/** A function call from the Live API */
export interface LiveFunctionCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/** Result of a tool execution */
export interface ToolResult {
  id: string;
  name: string;
  response: Record<string, unknown>;
  /** How long the tool took in ms */
  durationMs: number;
  /** Whether the tool was cancelled */
  wasCancelled: boolean;
}

/** A simulated tool definition for the prototype */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>;
}

// ─── Session Bridge ─────────────────────────────────────────────────────────

/** Summary of a voice session for syncing back to text mode */
export interface VoiceSessionSummary {
  startedAt: number;
  endedAt: number;
  turnCount: number;
  toolCallCount: number;
  interruptionCount: number;
  transcript: TranscriptSegment[];
}

/** Condensed conversation context for injecting into Live API session */
export interface ConversationContext {
  systemInstruction: string;
  recentHistory: Array<{ role: 'user' | 'model'; text: string }>;
  activeTools: string[];
}

// ─── Voice Config ───────────────────────────────────────────────────────────

/** User-facing voice mode configuration */
export interface VoiceConfig {
  activationMode: 'push-to-talk' | 'vad' | 'wake-word';
  hotkey: string;
  voiceName: string;
  inputDevice: string;
  outputDevice: string;
  outputVolume: number;
  noiseGateThreshold: number;
  showTranscript: boolean;
  autoSyncContext: boolean;
  audioDriver: 'auto' | 'naudiodon' | 'sox';
}

/** Default voice configuration */
export const DEFAULT_VOICE_CONFIG: VoiceConfig = {
  activationMode: 'push-to-talk',
  hotkey: 'ctrl+shift+v',
  voiceName: 'Puck',
  inputDevice: 'default',
  outputDevice: 'default',
  outputVolume: 0.8,
  noiseGateThreshold: 0.02,
  showTranscript: true,
  autoSyncContext: true,
  audioDriver: 'auto',
};

// ─── Live API Protocol Types ────────────────────────────────────────────────

/** Audio data chunk for sending/receiving via Live API */
export interface AudioChunk {
  /** Base64-encoded PCM audio data */
  data: string;
  /** MIME type (e.g., 'audio/pcm;rate=16000') */
  mimeType: string;
}

/** Configuration for connecting to the Live API */
export interface LiveSessionConfig {
  model: string;
  apiKey: string;
  systemInstruction?: string;
  voiceName?: string;
  tools?: Array<{
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  }>;
}

/** Server content event from the Live API */
export interface ServerContentEvent {
  type: 'audio' | 'text' | 'turnComplete' | 'interrupted';
  audio?: AudioChunk;
  text?: string;
}

/** Tool call event from the Live API */
export interface ServerToolCallEvent {
  functionCalls: LiveFunctionCall[];
}

// ─── Circuit Breaker ────────────────────────────────────────────────────────

export enum CircuitState {
  CLOSED = 'CLOSED',
  OPEN = 'OPEN',
  HALF_OPEN = 'HALF_OPEN',
}

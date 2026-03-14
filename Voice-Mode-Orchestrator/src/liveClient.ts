/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  LiveSessionConfig,
  ServerContentEvent,
  ServerToolCallEvent,
  AudioChunk,
  LiveFunctionCall,
  ToolResult,
} from './types.js';

/**
 * Event types emitted by the LiveClient.
 */
export type LiveClientEvent =
  | { type: 'connected' }
  | { type: 'audio'; chunk: AudioChunk }
  | { type: 'text'; text: string }
  | { type: 'transcript'; text: string; role: 'user' | 'model' }
  | { type: 'turnComplete' }
  | { type: 'interrupted' }
  | { type: 'toolCall'; calls: LiveFunctionCall[] }
  | { type: 'error'; error: Error }
  | { type: 'disconnected'; reason: string };

/**
 * Abstraction over the Gemini Live API WebSocket connection.
 *
 * In the real implementation, this wraps `@google/genai`'s
 * `client.live.connect()` for BidiGenerateContent streaming.
 *
 * For the prototype, we provide both a real implementation stub
 * (GeminiLiveClient) and a mock (MockLiveClient) for testing.
 *
 * Protocol details (from Live API docs):
 * - Input: 16-bit PCM at 16kHz, little-endian, sent as base64
 * - Output: 16-bit PCM at 24kHz, little-endian, received as base64
 * - Server-side VAD detects speech start/end
 * - Barge-in: server sends `interrupted` when user speaks during output
 * - Tool calls: server sends FunctionCall parts, client responds with FunctionResponse
 * - Turn completion: server sends serverContent.turnComplete = true
 */
export interface ILiveClient {
  /** Connect to the Live API */
  connect(config: LiveSessionConfig): Promise<void>;
  /** Send an audio chunk to the server */
  sendAudio(chunk: AudioChunk): void;
  /** Send tool execution results back to the server */
  sendToolResponse(results: ToolResult[]): void;
  /** Signal end of user turn (for push-to-talk mode) */
  sendEndOfTurn(): void;
  /** Disconnect from the Live API */
  disconnect(): Promise<void>;
  /** Whether the client is currently connected */
  readonly isConnected: boolean;
  /** Register event listener */
  on(listener: (event: LiveClientEvent) => void): () => void;
}

/**
 * Real Live API client — wraps @google/genai SDK.
 *
 * In the prototype, this shows the exact API surface that would
 * be used with the real SDK. For testing, use MockLiveClient.
 */
export class GeminiLiveClient implements ILiveClient {
  private _isConnected = false;
  private _listeners: Array<(event: LiveClientEvent) => void> = [];
  private _session: unknown = null;

  get isConnected(): boolean {
    return this._isConnected;
  }

  async connect(config: LiveSessionConfig): Promise<void> {
    // Real implementation would use:
    //
    // const { GoogleGenAI } = await import('@google/genai');
    // const client = new GoogleGenAI({ apiKey: config.apiKey });
    // this._session = await client.live.connect({
    //   model: config.model,
    //   config: {
    //     responseModalities: ['AUDIO', 'TEXT'],
    //     speechConfig: {
    //       voiceConfig: {
    //         prebuiltVoiceConfig: {
    //           voiceName: config.voiceName ?? 'Puck',
    //         },
    //       },
    //     },
    //     systemInstruction: config.systemInstruction
    //       ? { parts: [{ text: config.systemInstruction }] }
    //       : undefined,
    //     tools: config.tools ? [{ functionDeclarations: config.tools }] : undefined,
    //     inputAudioTranscription: {},
    //     outputAudioTranscription: {},
    //   },
    // });
    //
    // this._session.on('message', (msg) => this.handleServerMessage(msg));
    // this._session.on('error', (err) => this.emit({ type: 'error', error: err }));
    // this._session.on('close', () => this.emit({ type: 'disconnected', reason: 'closed' }));

    this._isConnected = true;
    this.emit({ type: 'connected' });
  }

  sendAudio(chunk: AudioChunk): void {
    if (!this._isConnected) return;
    // Real: this._session.sendRealtimeInput({ audio: { data: chunk.data, mimeType: chunk.mimeType } });
  }

  sendToolResponse(results: ToolResult[]): void {
    if (!this._isConnected) return;
    // Real: this._session.sendToolResponse({
    //   functionResponses: results.map(r => ({
    //     id: r.id,
    //     name: r.name,
    //     response: r.response,
    //   })),
    // });
  }

  sendEndOfTurn(): void {
    if (!this._isConnected) return;
    // Real: this._session.sendClientContent({ turnComplete: true });
  }

  async disconnect(): Promise<void> {
    if (!this._isConnected) return;
    // Real: await this._session.close();
    this._isConnected = false;
    this.emit({ type: 'disconnected', reason: 'user requested' });
  }

  on(listener: (event: LiveClientEvent) => void): () => void {
    this._listeners.push(listener);
    return () => {
      this._listeners = this._listeners.filter((l) => l !== listener);
    };
  }

  private emit(event: LiveClientEvent): void {
    for (const listener of this._listeners) {
      listener(event);
    }
  }
}

/**
 * Mock Live API client for deterministic testing.
 *
 * Allows test code to simulate server events (audio, tool calls,
 * interruptions, disconnects) and verify client behavior.
 */
export class MockLiveClient implements ILiveClient {
  private _isConnected = false;
  private _listeners: Array<(event: LiveClientEvent) => void> = [];
  private _sentAudio: AudioChunk[] = [];
  private _sentToolResponses: ToolResult[][] = [];
  private _endOfTurnCount = 0;
  private _connectConfig: LiveSessionConfig | null = null;

  get isConnected(): boolean {
    return this._isConnected;
  }

  /** Audio chunks sent by the client */
  get sentAudio(): readonly AudioChunk[] {
    return this._sentAudio;
  }

  /** Tool responses sent by the client */
  get sentToolResponses(): readonly ToolResult[][] {
    return this._sentToolResponses;
  }

  /** Number of end-of-turn signals sent */
  get endOfTurnCount(): number {
    return this._endOfTurnCount;
  }

  /** The config used for the last connect() call */
  get connectConfig(): LiveSessionConfig | null {
    return this._connectConfig;
  }

  async connect(config: LiveSessionConfig): Promise<void> {
    this._connectConfig = config;
    this._isConnected = true;
    this.emit({ type: 'connected' });
  }

  sendAudio(chunk: AudioChunk): void {
    this._sentAudio.push(chunk);
  }

  sendToolResponse(results: ToolResult[]): void {
    this._sentToolResponses.push(results);
  }

  sendEndOfTurn(): void {
    this._endOfTurnCount++;
  }

  async disconnect(): Promise<void> {
    this._isConnected = false;
    this.emit({ type: 'disconnected', reason: 'user requested' });
  }

  on(listener: (event: LiveClientEvent) => void): () => void {
    this._listeners.push(listener);
    return () => {
      this._listeners = this._listeners.filter((l) => l !== listener);
    };
  }

  // ─── Test helpers ────────────────────────────────────────────

  /** Simulate the server sending an audio response chunk */
  simulateAudioResponse(data: string): void {
    this.emit({
      type: 'audio',
      chunk: { data, mimeType: 'audio/pcm;rate=24000' },
    });
  }

  /** Simulate the server sending text */
  simulateTextResponse(text: string): void {
    this.emit({ type: 'text', text });
  }

  /** Simulate transcript from input/output audio transcription */
  simulateTranscript(text: string, role: 'user' | 'model'): void {
    this.emit({ type: 'transcript', text, role });
  }

  /** Simulate turn completion */
  simulateTurnComplete(): void {
    this.emit({ type: 'turnComplete' });
  }

  /** Simulate server-detected interruption (barge-in) */
  simulateInterruption(): void {
    this.emit({ type: 'interrupted' });
  }

  /** Simulate tool call from the model */
  simulateToolCall(calls: LiveFunctionCall[]): void {
    this.emit({ type: 'toolCall', calls });
  }

  /** Simulate connection error */
  simulateError(error: Error): void {
    this.emit({ type: 'error', error });
  }

  /** Simulate unexpected disconnect */
  simulateDisconnect(reason: string): void {
    this._isConnected = false;
    this.emit({ type: 'disconnected', reason });
  }

  /** Reset all tracked state */
  reset(): void {
    this._sentAudio = [];
    this._sentToolResponses = [];
    this._endOfTurnCount = 0;
    this._connectConfig = null;
    this._isConnected = false;
    this._listeners = [];
  }

  private emit(event: LiveClientEvent): void {
    for (const listener of this._listeners) {
      listener(event);
    }
  }
}

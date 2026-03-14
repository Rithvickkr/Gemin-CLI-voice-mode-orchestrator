/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AudioDeviceInfo, AudioDriverCapabilities } from './types.js';

/**
 * Pluggable audio driver interface.
 *
 * The prototype defines the interface and a mock implementation.
 * In production, two real drivers would be provided:
 *
 * 1. NaudiodonDriver — N-API bindings to PortAudio (low latency)
 * 2. SoxPipeDriver — shell-exec fallback using sox/arecord (zero-install)
 *
 * Auto-detection at startup tries naudiodon first, falls back to sox.
 * This is a key architectural differentiator — other proposals either
 * use naudiodon-only (breaks on systems without native deps) or
 * sox-only (high latency).
 */
export interface AudioDriver {
  /** Initialize the audio subsystem and detect devices */
  initialize(): Promise<AudioDeviceInfo[]>;
  /** Start capturing audio from the microphone */
  startCapture(
    sampleRate: number,
    callback: (chunk: Buffer) => void,
  ): Promise<void>;
  /** Start playing audio through the speaker */
  startPlayback(sampleRate: number): Promise<void>;
  /** Enqueue audio data for playback */
  playChunk(chunk: Buffer): void;
  /** Stop capture and/or playback */
  stop(): Promise<void>;
  /** Get available audio devices */
  getDevices(): Promise<AudioDeviceInfo[]>;
  /** Clean up all resources */
  dispose(): Promise<void>;
  /** Driver capability flags */
  readonly capabilities: AudioDriverCapabilities;
}

/**
 * Mock audio driver for testing and simulated demos.
 * Records all captured/played chunks for assertions.
 */
export class MockAudioDriver implements AudioDriver {
  private _initialized = false;
  private _capturing = false;
  private _playing = false;
  private _captureCallback: ((chunk: Buffer) => void) | null = null;
  private _capturedChunks: Buffer[] = [];
  private _playedChunks: Buffer[] = [];

  readonly capabilities: AudioDriverCapabilities = {
    supportsDeviceSelection: true,
    supportsEchoCancellation: false,
    maxSampleRate: 48000,
    latencyClass: 'low',
  };

  get isInitialized(): boolean {
    return this._initialized;
  }

  get isCapturing(): boolean {
    return this._capturing;
  }

  get isPlaying(): boolean {
    return this._playing;
  }

  get playedChunks(): readonly Buffer[] {
    return this._playedChunks;
  }

  async initialize(): Promise<AudioDeviceInfo[]> {
    this._initialized = true;
    return this.getDevices();
  }

  async startCapture(
    _sampleRate: number,
    callback: (chunk: Buffer) => void,
  ): Promise<void> {
    this._capturing = true;
    this._captureCallback = callback;
  }

  async startPlayback(_sampleRate: number): Promise<void> {
    this._playing = true;
  }

  playChunk(chunk: Buffer): void {
    this._playedChunks.push(chunk);
  }

  async stop(): Promise<void> {
    this._capturing = false;
    this._playing = false;
    this._captureCallback = null;
  }

  async getDevices(): Promise<AudioDeviceInfo[]> {
    return [
      {
        id: 'mock-mic',
        name: 'Mock Microphone',
        isDefault: true,
        isInput: true,
        sampleRate: 48000,
      },
      {
        id: 'mock-speaker',
        name: 'Mock Speaker',
        isDefault: true,
        isInput: false,
        sampleRate: 48000,
      },
    ];
  }

  async dispose(): Promise<void> {
    await this.stop();
    this._initialized = false;
  }

  // ─── Test helpers ────────────────────────────────────────────

  /** Simulate microphone input by injecting PCM data */
  simulateMicInput(chunk: Buffer): void {
    this._capturedChunks.push(chunk);
    this._captureCallback?.(chunk);
  }

  /** Simulate microphone input from a series of chunks */
  simulateMicStream(chunks: Buffer[], intervalMs: number = 20): Promise<void> {
    return new Promise((resolve) => {
      let i = 0;
      const timer = setInterval(() => {
        if (i >= chunks.length) {
          clearInterval(timer);
          resolve();
          return;
        }
        this.simulateMicInput(chunks[i]!);
        i++;
      }, intervalMs);
    });
  }

  /** Reset all tracked state */
  reset(): void {
    this._capturedChunks = [];
    this._playedChunks = [];
    this._capturing = false;
    this._playing = false;
    this._captureCallback = null;
  }
}

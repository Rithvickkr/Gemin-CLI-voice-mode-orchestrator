/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MockLiveClient } from './liveClient.js';
import type { LiveSessionConfig, LiveFunctionCall } from './types.js';

describe('MockLiveClient', () => {
  let client: MockLiveClient;
  const config: LiveSessionConfig = {
    model: 'gemini-2.5-flash-native-audio-preview',
    apiKey: 'test-key',
    systemInstruction: 'You are helpful.',
    voiceName: 'Puck',
  };

  beforeEach(() => {
    client = new MockLiveClient();
  });

  describe('connection lifecycle', () => {
    it('starts disconnected', () => {
      expect(client.isConnected).toBe(false);
    });

    it('connects successfully', async () => {
      await client.connect(config);
      expect(client.isConnected).toBe(true);
    });

    it('emits connected event', async () => {
      const events: string[] = [];
      client.on((e) => events.push(e.type));
      await client.connect(config);
      expect(events).toContain('connected');
    });

    it('stores connect config', async () => {
      await client.connect(config);
      expect(client.connectConfig).toEqual(config);
    });

    it('disconnects and emits event', async () => {
      await client.connect(config);
      const events: string[] = [];
      client.on((e) => events.push(e.type));
      await client.disconnect();
      expect(client.isConnected).toBe(false);
      expect(events).toContain('disconnected');
    });
  });

  describe('sending data', () => {
    it('tracks sent audio chunks', async () => {
      await client.connect(config);
      client.sendAudio({ data: 'base64audio', mimeType: 'audio/pcm;rate=16000' });
      client.sendAudio({ data: 'more_audio', mimeType: 'audio/pcm;rate=16000' });
      expect(client.sentAudio).toHaveLength(2);
    });

    it('tracks sent tool responses', async () => {
      await client.connect(config);
      client.sendToolResponse([{
        id: '1', name: 'echo', response: { result: 'ok' },
        durationMs: 10, wasCancelled: false,
      }]);
      expect(client.sentToolResponses).toHaveLength(1);
    });

    it('tracks end-of-turn signals', async () => {
      await client.connect(config);
      client.sendEndOfTurn();
      client.sendEndOfTurn();
      expect(client.endOfTurnCount).toBe(2);
    });
  });

  describe('server event simulation', () => {
    it('simulateAudioResponse emits audio event', async () => {
      await client.connect(config);
      const events: Array<{ type: string }> = [];
      client.on((e) => events.push(e));
      client.simulateAudioResponse('audiodata');
      expect(events).toHaveLength(1);
      expect(events[0]!.type).toBe('audio');
    });

    it('simulateTextResponse emits text event', async () => {
      const events: Array<{ type: string }> = [];
      client.on((e) => events.push(e));
      client.simulateTextResponse('Hello!');
      expect(events.some((e) => e.type === 'text')).toBe(true);
    });

    it('simulateTranscript emits transcript event', () => {
      const events: Array<{ type: string }> = [];
      client.on((e) => events.push(e));
      client.simulateTranscript('Hello Gemini', 'user');
      expect(events.some((e) => e.type === 'transcript')).toBe(true);
    });

    it('simulateTurnComplete emits turnComplete event', () => {
      const events: Array<{ type: string }> = [];
      client.on((e) => events.push(e));
      client.simulateTurnComplete();
      expect(events.some((e) => e.type === 'turnComplete')).toBe(true);
    });

    it('simulateInterruption emits interrupted event', () => {
      const events: Array<{ type: string }> = [];
      client.on((e) => events.push(e));
      client.simulateInterruption();
      expect(events.some((e) => e.type === 'interrupted')).toBe(true);
    });

    it('simulateToolCall emits toolCall event with function calls', () => {
      const calls: LiveFunctionCall[] = [
        { id: '1', name: 'read_file', args: { path: '/src/index.ts' } },
      ];
      const events: unknown[] = [];
      client.on((e) => events.push(e));
      client.simulateToolCall(calls);
      expect(events).toHaveLength(1);
    });

    it('simulateError emits error event', () => {
      const events: Array<{ type: string }> = [];
      client.on((e) => events.push(e));
      client.simulateError(new Error('WebSocket closed'));
      expect(events.some((e) => e.type === 'error')).toBe(true);
    });

    it('simulateDisconnect sets isConnected to false', async () => {
      await client.connect(config);
      client.simulateDisconnect('network error');
      expect(client.isConnected).toBe(false);
    });
  });

  describe('event listener management', () => {
    it('supports multiple listeners', () => {
      const events1: string[] = [];
      const events2: string[] = [];
      client.on((e) => events1.push(e.type));
      client.on((e) => events2.push(e.type));
      client.simulateTurnComplete();
      expect(events1).toHaveLength(1);
      expect(events2).toHaveLength(1);
    });

    it('unsubscribe removes listener', () => {
      const events: string[] = [];
      const unsub = client.on((e) => events.push(e.type));
      client.simulateTurnComplete();
      expect(events).toHaveLength(1);
      unsub();
      client.simulateTurnComplete();
      expect(events).toHaveLength(1); // no new event
    });
  });

  describe('reset', () => {
    it('clears all tracked state', async () => {
      await client.connect(config);
      client.sendAudio({ data: 'a', mimeType: 'audio/pcm;rate=16000' });
      client.sendEndOfTurn();
      client.reset();
      expect(client.isConnected).toBe(false);
      expect(client.sentAudio).toHaveLength(0);
      expect(client.endOfTurnCount).toBe(0);
      expect(client.connectConfig).toBeNull();
    });
  });
});

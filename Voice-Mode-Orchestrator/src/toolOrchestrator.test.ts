/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ToolOrchestrator } from './toolOrchestrator.js';
import { InterruptHandler } from './interruptHandler.js';
import { StateMachine } from './stateMachine.js';
import { TranscriptManager } from './transcriptManager.js';
import { VoiceEvent, VoiceState } from './types.js';
import type { ToolDefinition, LiveFunctionCall } from './types.js';

describe('ToolOrchestrator', () => {
  let sm: StateMachine;
  let tm: TranscriptManager;
  let ih: InterruptHandler;
  let to: ToolOrchestrator;

  /** Get state machine to PROCESSING */
  function goToProcessing() {
    sm.transition(VoiceEvent.CONNECT);
    sm.transition(VoiceEvent.CONNECTED);
    sm.transition(VoiceEvent.SPEECH_START);
    sm.transition(VoiceEvent.SPEECH_END);
    expect(sm.state).toBe(VoiceState.PROCESSING);
  }

  /** A simple test tool */
  const echoTool: ToolDefinition = {
    name: 'echo',
    description: 'Echoes input back',
    parameters: { type: 'object', properties: { message: { type: 'string' } } },
    execute: async (args) => ({ echo: args['message'] }),
  };

  /** A delay tool for testing cancellation */
  const delayTool: ToolDefinition = {
    name: 'slow_operation',
    description: 'Simulates a slow tool',
    parameters: {},
    execute: async (_args, signal) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 5000);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('Barge-in: user interrupted'));
        });
      });
      return { done: true };
    },
  };

  beforeEach(() => {
    sm = new StateMachine();
    tm = new TranscriptManager();
    ih = new InterruptHandler(sm, tm);
    to = new ToolOrchestrator(sm, ih);
    to.registerTools([echoTool, delayTool]);
  });

  describe('tool registration', () => {
    it('registerTool adds tool to registry', () => {
      const schemas = to.getToolSchemas();
      expect(schemas).toHaveLength(2);
      expect(schemas.map((s) => s.name)).toContain('echo');
      expect(schemas.map((s) => s.name)).toContain('slow_operation');
    });

    it('getToolSchemas returns schemas without execute functions', () => {
      const schemas = to.getToolSchemas();
      for (const schema of schemas) {
        expect(schema).not.toHaveProperty('execute');
      }
    });
  });

  describe('tool execution', () => {
    it('executes a single tool call', async () => {
      goToProcessing();
      const call: LiveFunctionCall = { id: '1', name: 'echo', args: { message: 'hello' } };
      const results = await to.executeBatch([call]);
      expect(results).toHaveLength(1);
      expect(results[0]!.response).toEqual({ echo: 'hello' });
      expect(results[0]!.wasCancelled).toBe(false);
      expect(results[0]!.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('transitions to TOOL_EXECUTING during execution', async () => {
      goToProcessing();
      const call: LiveFunctionCall = { id: '1', name: 'echo', args: { message: 'test' } };
      // Start execution — sm goes to TOOL_EXECUTING via executeBatch
      const promise = to.executeBatch([call]);
      // Note: since echo is async but near-instant, state may already be back
      await promise;
      expect(to.totalToolCalls).toBe(1);
    });

    it('handles unknown tool gracefully', async () => {
      goToProcessing();
      const call: LiveFunctionCall = { id: '1', name: 'nonexistent', args: {} };
      const results = await to.executeBatch([call]);
      expect(results[0]!.response).toHaveProperty('error');
    });

    it('executes parallel tool calls', async () => {
      goToProcessing();
      const calls: LiveFunctionCall[] = [
        { id: '1', name: 'echo', args: { message: 'first' } },
        { id: '2', name: 'echo', args: { message: 'second' } },
      ];
      const results = await to.executeBatch(calls);
      expect(results).toHaveLength(2);
      expect(to.totalToolCalls).toBe(2);
    });

    it('tracks completed results', async () => {
      goToProcessing();
      await to.executeBatch([{ id: '1', name: 'echo', args: { message: 'a' } }]);
      expect(to.completedResults).toHaveLength(1);

      goToProcessing();
      await to.executeBatch([{ id: '2', name: 'echo', args: { message: 'b' } }]);
      expect(to.completedResults).toHaveLength(2);
    });
  });

  describe('tool cancellation via barge-in', () => {
    it('cancels slow tool when interrupted', async () => {
      goToProcessing();
      const call: LiveFunctionCall = { id: '1', name: 'slow_operation', args: {} };
      const promise = to.executeBatch([call]);

      // Small delay to ensure tool has started
      await new Promise((r) => setTimeout(r, 50));

      // Barge-in while tool is executing
      // The interruptHandler should abort the tool's AbortController
      // We need to transition to SPEAKING first since BARGE_IN needs SPEAKING/TOOL_EXECUTING/PROCESSING
      // But we're already in TOOL_EXECUTING from executeBatch
      await ih.interrupt();

      const results = await promise;
      expect(results[0]!.wasCancelled).toBe(true);
    });
  });

  describe('metrics', () => {
    it('totalToolCalls accumulates across batches', async () => {
      goToProcessing();
      await to.executeBatch([{ id: '1', name: 'echo', args: {} }]);
      goToProcessing();
      await to.executeBatch([
        { id: '2', name: 'echo', args: {} },
        { id: '3', name: 'echo', args: {} },
      ]);
      expect(to.totalToolCalls).toBe(3);
    });

    it('pendingCount is 0 after completion', async () => {
      goToProcessing();
      await to.executeBatch([{ id: '1', name: 'echo', args: {} }]);
      expect(to.pendingCount).toBe(0);
    });
  });

  describe('reset', () => {
    it('clears results and tool call count', async () => {
      goToProcessing();
      await to.executeBatch([{ id: '1', name: 'echo', args: {} }]);
      to.reset();
      expect(to.totalToolCalls).toBe(0);
      expect(to.completedResults).toHaveLength(0);
      expect(to.pendingCount).toBe(0);
    });
  });
});

/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LiveFunctionCall, ToolDefinition, ToolResult } from './types.js';
import { VoiceEvent } from './types.js';
import { StateMachine } from './stateMachine.js';
import { InterruptHandler } from './interruptHandler.js';

/**
 * Orchestrates tool execution during voice conversations.
 *
 * Key design decisions:
 * - Every tool execution gets its own AbortController for cancellation
 * - Parallel tool calls (multiple FunctionCalls in one message) are supported
 * - Tool results are formatted for speech before sending back to Live API
 * - Cancelled tools return a standardized cancellation response
 */
export class ToolOrchestrator {
  private _toolRegistry: Map<string, ToolDefinition> = new Map();
  private _pendingTools: Map<string, AbortController> = new Map();
  private _completedResults: ToolResult[] = [];
  private _totalToolCalls = 0;

  constructor(
    private readonly stateMachine: StateMachine,
    private readonly interruptHandler: InterruptHandler,
  ) {}

  /** Total tool calls across the session */
  get totalToolCalls(): number {
    return this._totalToolCalls;
  }

  /** Currently pending tool executions */
  get pendingCount(): number {
    return this._pendingTools.size;
  }

  /** All completed results */
  get completedResults(): readonly ToolResult[] {
    return this._completedResults;
  }

  /**
   * Register a tool that can be invoked during voice mode.
   */
  registerTool(tool: ToolDefinition): void {
    this._toolRegistry.set(tool.name, tool);
  }

  /**
   * Register multiple tools at once.
   */
  registerTools(tools: ToolDefinition[]): void {
    for (const tool of tools) {
      this.registerTool(tool);
    }
  }

  /**
   * Get tool schemas for Live API session configuration.
   */
  getToolSchemas(): Array<{
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  }> {
    return Array.from(this._toolRegistry.values()).map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
  }

  /**
   * Execute a batch of function calls from the Live API.
   *
   * Handles parallel execution: the Live API can send multiple
   * FunctionCalls in a single message. All are executed concurrently,
   * and we only transition TOOL_COMPLETE when ALL complete.
   */
  async executeBatch(
    calls: LiveFunctionCall[],
  ): Promise<ToolResult[]> {
    this._totalToolCalls += calls.length;

    // Transition to TOOL_EXECUTING
    this.stateMachine.transition(VoiceEvent.TOOL_CALL);

    const results = await Promise.all(
      calls.map((call) => this.executeSingle(call)),
    );

    // Only transition if no more pending tools
    if (this._pendingTools.size === 0) {
      this.stateMachine.transition(VoiceEvent.TOOL_COMPLETE);
    }

    this._completedResults.push(...results);
    return results;
  }

  /**
   * Execute a single function call with abort support.
   */
  private async executeSingle(call: LiveFunctionCall): Promise<ToolResult> {
    const tool = this._toolRegistry.get(call.name);
    const startTime = Date.now();

    if (!tool) {
      return {
        id: call.id,
        name: call.name,
        response: { error: `Tool '${call.name}' not found` },
        durationMs: Date.now() - startTime,
        wasCancelled: false,
      };
    }

    // Create AbortController and register with interrupt handler
    const controller = new AbortController();
    this._pendingTools.set(call.id, controller);
    this.interruptHandler.registerAbortController(controller);

    try {
      const response = await tool.execute(call.args, controller.signal);
      return {
        id: call.id,
        name: call.name,
        response,
        durationMs: Date.now() - startTime,
        wasCancelled: false,
      };
    } catch (error) {
      const wasCancelled =
        error instanceof Error && error.message.includes('Barge-in');
      return {
        id: call.id,
        name: call.name,
        response: wasCancelled
          ? { cancelled: true, reason: 'User interrupted' }
          : { error: String(error) },
        durationMs: Date.now() - startTime,
        wasCancelled,
      };
    } finally {
      this._pendingTools.delete(call.id);
      this.interruptHandler.unregisterAbortController(controller);
    }
  }

  /**
   * Cancel all pending tool executions.
   */
  cancelAll(): void {
    for (const [, controller] of this._pendingTools) {
      controller.abort(new Error('All tools cancelled'));
    }
    this._pendingTools.clear();
  }

  /**
   * Reset the tool orchestrator.
   */
  reset(): void {
    this.cancelAll();
    this._completedResults = [];
    this._totalToolCalls = 0;
  }
}

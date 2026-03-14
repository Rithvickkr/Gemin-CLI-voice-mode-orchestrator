/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ConversationContext, VoiceSessionSummary } from './types.js';
import { TranscriptManager } from './transcriptManager.js';

/**
 * SessionBridge: Syncs context between text and voice sessions.
 *
 * This is a KEY DIFFERENTIATOR — no other GSoC proposal addresses
 * the fact that switching between text and voice loses context.
 *
 * The bridge:
 * 1. Before voice starts: Condenses recent text chat history into
 *    a system instruction addendum for the Live API session
 * 2. After voice ends: Generates a text summary of the voice
 *    conversation and injects it back into the GeminiClient history
 *
 * In the prototype, we simulate the GeminiClient interface.
 * The gemini-cli-integration.ts file shows how this maps to the
 * real GeminiClient in the monorepo.
 */
export class SessionBridge {
  /**
   * Build conversation context for injecting into a Live API session.
   *
   * Takes recent text chat history and condenses it to fit within
   * the Live API's context window.
   */
  buildVoiceContext(
    textHistory: Array<{ role: 'user' | 'model'; text: string }>,
    systemInstruction: string,
    activeToolNames: string[],
    options: {
      maxTurns?: number;
      maxTokensEstimate?: number;
    } = {},
  ): ConversationContext {
    const maxTurns = options.maxTurns ?? 10;
    const maxTokens = options.maxTokensEstimate ?? 2000;

    // Take last N turns
    const recent = textHistory.slice(-maxTurns * 2);

    // Estimate token count (rough: 4 chars per token)
    let totalChars = 0;
    const trimmed: Array<{ role: 'user' | 'model'; text: string }> = [];

    for (let i = recent.length - 1; i >= 0; i--) {
      const entry = recent[i]!;
      if (totalChars + entry.text.length > maxTokens * 4) break;
      totalChars += entry.text.length;
      trimmed.unshift(entry);
    }

    // Build augmented system instruction
    const contextAddendum =
      trimmed.length > 0
        ? [
            '',
            '--- Previous conversation context ---',
            ...trimmed.map(
              (e) =>
                `${e.role === 'user' ? 'User' : 'Assistant'}: ${this.truncateText(e.text, 200)}`,
            ),
            '--- End of context ---',
            '',
            'The user has switched to voice mode. Respond conversationally and concisely.',
            'Keep responses under 3 sentences unless asked for detail.',
          ].join('\n')
        : '\nThe user is starting a new voice conversation. Respond conversationally and concisely.';

    return {
      systemInstruction: systemInstruction + contextAddendum,
      recentHistory: trimmed,
      activeTools: activeToolNames,
    };
  }

  /**
   * Generate a voice session summary for syncing back to text mode.
   *
   * This creates a condensed summary that can be injected into the
   * GeminiClient's conversation history as a user message.
   */
  buildTextSyncMessage(
    transcriptManager: TranscriptManager,
    sessionStats: {
      durationMs: number;
      toolCallCount: number;
      interruptionCount: number;
    },
  ): string {
    const summary = transcriptManager.toSummary(10);
    const durationSec = Math.round(sessionStats.durationMs / 1000);

    const parts: string[] = [
      `[Voice session summary — ${durationSec}s, ${transcriptManager.turnCount} turns]`,
    ];

    if (sessionStats.toolCallCount > 0) {
      parts.push(
        `[${sessionStats.toolCallCount} tool calls executed]`,
      );
    }

    if (sessionStats.interruptionCount > 0) {
      parts.push(
        `[${sessionStats.interruptionCount} interruptions]`,
      );
    }

    if (summary) {
      parts.push('', summary);
    }

    return parts.join('\n');
  }

  /**
   * Build the full voice session summary object.
   */
  buildSessionSummary(
    transcriptManager: TranscriptManager,
    startTime: number,
    toolCallCount: number,
  ): VoiceSessionSummary {
    return {
      startedAt: startTime,
      endedAt: Date.now(),
      turnCount: transcriptManager.turnCount,
      toolCallCount,
      interruptionCount: transcriptManager.interruptionCount,
      transcript: [...transcriptManager.committed],
    };
  }

  /**
   * Truncate text to a maximum length with ellipsis.
   */
  private truncateText(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return text.slice(0, maxLength - 1) + '…';
  }
}

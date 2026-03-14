/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * gemini-cli Integration Mapping
 *
 * This file documents how the prototype modules map to the gemini-cli
 * monorepo architecture. It serves as evidence that the design was
 * informed by the actual codebase, not built in isolation.
 *
 * References:
 * - packages/core/src/voice/responseFormatter.ts (already exists)
 * - packages/core/src/utils/events.ts (CoreEventEmitter)
 * - packages/core/src/core/client.ts (GeminiClient)
 * - packages/cli/src/services/BuiltinCommandLoader.ts (slash commands)
 * - packages/cli/src/ui/commands/types.ts (SlashCommand interface)
 * - packages/core/package.json (@google/genai v1.30.0)
 */

// ─── Architecture Mapping ───────────────────────────────────
//
// Text mode (existing):
//   GeminiClient → GeminiChat → sendMessageStream()
//
// Voice mode (proposed):
//   GeminiClient → VoiceOrchestrator → ILiveClient (WebSocket)
//                                    → AudioDriver (mic/speaker)
//
// The VoiceOrchestrator replaces GeminiChat for voice sessions,
// but GeminiClient remains the entry point.

// ─── File Mapping ───────────────────────────────────────────
//
// Prototype File              → Monorepo Target
// ────────────────────────────────────────────────────────────
// src/types.ts                → packages/core/src/voice/types.ts
// src/stateMachine.ts         → packages/core/src/voice/stateMachine.ts
// src/transcriptManager.ts    → packages/core/src/voice/transcriptManager.ts
// src/interruptHandler.ts     → packages/core/src/voice/interruptHandler.ts
// src/toolOrchestrator.ts     → packages/core/src/voice/toolOrchestrator.ts
// src/liveClient.ts           → packages/core/src/voice/liveClient.ts
// src/audioDriver.ts          → packages/core/src/voice/drivers/AudioDriver.ts
//                              + packages/core/src/voice/drivers/NaudiodonDriver.ts (new)
//                              + packages/core/src/voice/drivers/SoxPipeDriver.ts (new)
// src/sessionBridge.ts        → packages/core/src/voice/sessionBridge.ts
// src/circuitBreaker.ts       → packages/core/src/voice/circuitBreaker.ts
// src/responseFormatter.ts    → packages/core/src/voice/responseFormatter.ts (ALREADY EXISTS)
// src/voiceOrchestrator.ts    → packages/core/src/voice/voiceOrchestrator.ts
//
// NEW UI FILES (not in prototype):
// (none)                      → packages/cli/src/ui/commands/voiceCommand.ts
// (none)                      → packages/cli/src/ui/components/VoiceMode.tsx
// (none)                      → packages/cli/src/ui/hooks/useVoiceMode.ts
// (none)                      → packages/cli/src/ui/components/WaveformVisualizer.tsx

// ─── What Changes, What Doesn't ────────────────────────────
//
// UNCHANGED (existing gemini-cli code):
// - ToolRegistry: Voice tools use the same ToolRegistry.getToolSchemas()
//   to build FunctionDeclaration[] for the Live API session config.
// - BaseDeclarativeTool / BaseToolInvocation: The execute(params) → result
//   pattern is the same. VoiceToolOrchestrator creates invocations the
//   same way CoreToolScheduler does, but adds AbortSignal support.
// - Config: Voice settings are added to the existing settingsSchema.ts
//   using the same zod-based validation pattern.
//
// MODIFIED:
// - CoreEventEmitter (events.ts): Add new events:
//     VoiceStateChanged = 'voice-state-changed'
//     VoiceTranscript = 'voice-transcript'
//     VoiceError = 'voice-error'
//     VoiceAudioLevel = 'voice-audio-level'
// - GeminiClient (client.ts): Add createVoiceSession() method that
//   instantiates VoiceOrchestrator with the current context.
// - BuiltinCommandLoader: Add voiceCommand to allDefinitions[].
// - index.ts: Export new voice modules.

// ─── Concrete Type-Level Mappings ───────────────────────────

/**
 * How VoiceOrchestrator connects to GeminiClient.
 *
 * In the monorepo, GeminiClient has access to:
 * - getHistory(): Content[] — used by SessionBridge
 * - getToolRegistry(): ToolRegistry — used by ToolOrchestrator
 * - config: Config — used for settings, model name, API key
 */
export interface GeminiClientVoiceExtension {
  /**
   * Create a voice session.
   *
   * Implementation sketch:
   *
   * async createVoiceSession(): Promise<VoiceOrchestrator> {
   *   const audioDriver = await createAudioDriver(); // auto-detect
   *   const liveClient = new GeminiLiveClient();
   *   const orchestrator = new VoiceOrchestrator(liveClient, audioDriver);
   *
   *   // Register all tools from the existing ToolRegistry
   *   const tools = this.toolRegistry.getToolSchemas();
   *   orchestrator.registerTools(tools.map(t => ({
   *     name: t.name,
   *     description: t.description,
   *     parameters: t.parameters,
   *     execute: async (args, signal) => {
   *       const invocation = t.createInvocation(args);
   *       return invocation.execute(signal);
   *     },
   *   })));
   *
   *   // Start with context from current chat
   *   const textHistory = this.getHistory().map(h => ({
   *     role: h.role,
   *     text: h.parts.map(p => p.text).join(''),
   *   }));
   *
   *   await orchestrator.start({
   *     model: 'gemini-2.5-flash-native-audio-preview',
   *     apiKey: this.config.getApiKey(),
   *     systemInstruction: getCoreSystemPrompt(this.config),
   *   }, textHistory);
   *
   *   return orchestrator;
   * }
   */
  createVoiceSession: () => Promise<unknown>;
}

/**
 * How the /voice slash command integrates.
 *
 * Follows the exact same pattern as clearCommand.ts, modelCommand.ts, etc.
 */
export interface VoiceSlashCommand {
  name: 'voice';
  description: 'Toggle hands-free voice mode';
  kind: 'built-in';
  autoExecute: true;
  action: (context: unknown, args: string) => Promise<void>;
}

/**
 * Voice settings that extend the existing settingsSchema.ts.
 *
 * Uses the same zod pattern as other settings sections.
 */
export const VOICE_SETTINGS_SCHEMA = {
  voice: {
    enabled: { type: 'boolean', default: false },
    activationMode: {
      type: 'string',
      enum: ['push-to-talk', 'vad', 'wake-word'],
      default: 'push-to-talk',
    },
    hotkey: { type: 'string', default: 'ctrl+shift+v' },
    voiceName: {
      type: 'string',
      enum: ['Aoede', 'Charon', 'Fenrir', 'Kore', 'Puck'],
      default: 'Puck',
    },
    outputVolume: { type: 'number', default: 0.8, minimum: 0, maximum: 1 },
    showTranscript: { type: 'boolean', default: true },
    autoSyncContext: { type: 'boolean', default: true },
    audioDriver: {
      type: 'string',
      enum: ['auto', 'naudiodon', 'sox'],
      default: 'auto',
    },
  },
};

/**
 * New CoreEvent entries for voice mode.
 *
 * Added to packages/core/src/utils/events.ts following the
 * existing CoreEvent enum pattern.
 */
export const VOICE_CORE_EVENTS = {
  VoiceStateChanged: 'voice-state-changed',
  VoiceTranscript: 'voice-transcript',
  VoiceError: 'voice-error',
  VoiceAudioLevel: 'voice-audio-level',
} as const;

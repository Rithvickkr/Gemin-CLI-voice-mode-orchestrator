/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Simulated demo — runs WITHOUT an API key.
 *
 * Demonstrates the three critical orchestration scenarios:
 * 1. Normal flow: LISTENING → PROCESSING → TOOL_EXEC → SPEAKING → LISTENING
 * 2. Barge-in: Model speaking → user interrupts → playback stops, partial committed with ✂
 * 3. Mid-tool interrupt: Tool executing → user changes intent → AbortController cancels tool
 *
 * Run: npm run demo
 */

import { VoiceOrchestrator } from './voiceOrchestrator.js';
import { MockLiveClient } from './liveClient.js';
import { MockAudioDriver } from './audioDriver.js';
import { VoiceState, VoiceEvent } from './types.js';
import type { ToolDefinition } from './types.js';

// ─── ANSI Colors ────────────────────────────────────────────

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  red: '\x1b[31m',
  bgBlue: '\x1b[44m',
  bgGreen: '\x1b[42m',
  bgRed: '\x1b[41m',
  bgYellow: '\x1b[43m',
};

function log(icon: string, msg: string, color = C.reset) {
  console.log(`  ${color}${icon} ${msg}${C.reset}`);
}

function header(title: string) {
  console.log();
  console.log(`${C.bold}${C.bgBlue} ${title} ${C.reset}`);
  console.log();
}

function stateLabel(state: VoiceState): string {
  const labels: Record<VoiceState, string> = {
    [VoiceState.IDLE]: `${C.dim}⏹ IDLE${C.reset}`,
    [VoiceState.CONNECTING]: `${C.yellow}⟳ CONNECTING${C.reset}`,
    [VoiceState.LISTENING]: `${C.green}🎤 LISTENING${C.reset}`,
    [VoiceState.SPEECH_DETECTED]: `${C.cyan}🗣 SPEECH${C.reset}`,
    [VoiceState.PROCESSING]: `${C.blue}⏳ PROCESSING${C.reset}`,
    [VoiceState.SPEAKING]: `${C.magenta}🔊 SPEAKING${C.reset}`,
    [VoiceState.INTERRUPTED]: `${C.red}✋ INTERRUPTED${C.reset}`,
    [VoiceState.TOOL_EXECUTING]: `${C.yellow}⚙ TOOL_EXEC${C.reset}`,
    [VoiceState.RECONNECTING]: `${C.yellow}🔄 RECONNECTING${C.reset}`,
    [VoiceState.ERROR]: `${C.red}❌ ERROR${C.reset}`,
  };
  return labels[state] ?? state;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ─── Test Tools ─────────────────────────────────────────────

const readFileTool: ToolDefinition = {
  name: 'read_file',
  description: 'Read a file from the workspace',
  parameters: { type: 'object', properties: { path: { type: 'string' } } },
  execute: async (args, signal) => {
    // Simulate file read with 600ms delay (cancellable)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 600);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('Barge-in: user interrupted'));
      });
    });
    return { content: `// Contents of ${args['path'] as string}\nexport function main() {}`, lines: 42 };
  },
};

const listFilesTool: ToolDefinition = {
  name: 'list_files',
  description: 'List files in a directory',
  parameters: { type: 'object', properties: { directory: { type: 'string' } } },
  execute: async (args) => {
    await sleep(200);
    return { files: ['index.ts', 'types.ts', 'utils.ts'], directory: args['directory'] };
  },
};

// ─── Scenarios ──────────────────────────────────────────────

async function scenario1_normalFlow() {
  header('SCENARIO 1: Normal Voice Conversation with Tool Call');
  log('📋', 'User asks "Show me the main file" → Model calls read_file → Speaks result');
  console.log();

  const client = new MockLiveClient();
  const driver = new MockAudioDriver();
  const orchestrator = new VoiceOrchestrator(client, driver);
  orchestrator.registerTools([readFileTool, listFilesTool]);

  // Track state changes
  orchestrator.on((event) => {
    if (event.type === 'stateChanged') {
      log('→', `State: ${stateLabel(event.state)}`);
    }
  });

  // Start session
  await orchestrator.start({ model: 'gemini-2.5-flash', apiKey: 'demo' });
  await sleep(100);

  // Simulate user speech
  log('🎤', 'User: "Show me the main file"', C.cyan);
  orchestrator.stateMachine.transition(VoiceEvent.SPEECH_START);
  orchestrator.transcriptManager.startPartial('user');
  orchestrator.transcriptManager.appendToPartial('Show me the main file');
  await sleep(300);

  // End of speech
  orchestrator.transcriptManager.commitPartial();
  orchestrator.endUserTurn();
  await sleep(200);

  // Model calls tool
  log('⚙', 'Model invokes read_file("/src/index.ts")', C.yellow);
  client.simulateToolCall([
    { id: 'call-1', name: 'read_file', args: { path: '/src/index.ts' } },
  ]);
  await sleep(800);

  // Model speaks result
  log('🔊', 'Model: "The file has 42 lines with a main function..."', C.magenta);
  client.simulateTextResponse('The file has 42 lines with a main function');
  orchestrator.transcriptManager.startPartial('model');
  orchestrator.transcriptManager.appendToPartial('The file has 42 lines with a main function');
  orchestrator.stateMachine.transition(VoiceEvent.RESPONSE_START);
  await sleep(500);

  client.simulateTurnComplete();
  await sleep(100);

  // Show transcript
  console.log();
  log('📝', `Transcript (${orchestrator.transcriptManager.turnCount} turns):`, C.bold);
  for (const seg of orchestrator.transcriptManager.committed) {
    const prefix = seg.role === 'user' ? `${C.cyan}User` : `${C.magenta}Assistant`;
    log('  ', `${prefix}: ${seg.text}${C.reset}`);
  }

  const summary = await orchestrator.stop();
  console.log();
  log('✅', `Session complete — ${summary.turnCount} turns, ${summary.toolCallCount} tool calls`, C.green);
}

async function scenario2_bargeIn() {
  header('SCENARIO 2: Barge-In (User Interrupts Model)');
  log('📋', 'Model is speaking a long response → User interrupts → Playback stops immediately');
  console.log();

  const client = new MockLiveClient();
  const driver = new MockAudioDriver();
  const orchestrator = new VoiceOrchestrator(client, driver);

  orchestrator.on((event) => {
    if (event.type === 'stateChanged') {
      log('→', `State: ${stateLabel(event.state)}`);
    }
    if (event.type === 'interrupted') {
      log('⚡', `Interrupt handled in ${event.latencyMs}ms`, C.red);
    }
  });

  await orchestrator.start({ model: 'gemini-2.5-flash', apiKey: 'demo' });
  await sleep(100);

  // User asks a question
  log('🎤', 'User: "Explain TypeScript generics in detail"', C.cyan);
  orchestrator.stateMachine.transition(VoiceEvent.SPEECH_START);
  orchestrator.transcriptManager.startPartial('user');
  orchestrator.transcriptManager.appendToPartial('Explain TypeScript generics in detail');
  orchestrator.transcriptManager.commitPartial();
  orchestrator.stateMachine.transition(VoiceEvent.SPEECH_END);
  await sleep(200);

  // Model starts long response
  log('🔊', 'Model starts speaking: "TypeScript generics allow you to write..."', C.magenta);
  orchestrator.stateMachine.transition(VoiceEvent.RESPONSE_START);
  orchestrator.transcriptManager.startPartial('model');
  orchestrator.transcriptManager.appendToPartial(
    'TypeScript generics allow you to write reusable, type-safe code. They work by'
  );
  await sleep(400);

  // USER BARGES IN
  log('🗣', '**USER INTERRUPTS** "Wait, just give me an example"', C.red + C.bold);
  await orchestrator.interruptHandler.interrupt();
  await sleep(200);

  // Check transcript shows ✂ marker
  const interrupted = orchestrator.transcriptManager.committed.find((s) => s.wasInterrupted);
  if (interrupted) {
    log('✂', `Interrupted text committed: "${interrupted.text}"`, C.yellow);
  }

  // Model responds to new intent
  log('🔊', 'Model responds to new question...', C.magenta);
  orchestrator.stateMachine.transition(VoiceEvent.SPEECH_START);
  orchestrator.transcriptManager.startPartial('user');
  orchestrator.transcriptManager.appendToPartial('Wait, just give me an example');
  orchestrator.transcriptManager.commitPartial();
  orchestrator.stateMachine.transition(VoiceEvent.SPEECH_END);
  orchestrator.stateMachine.transition(VoiceEvent.RESPONSE_START);
  orchestrator.transcriptManager.startPartial('model');
  orchestrator.transcriptManager.appendToPartial('Sure! Here is a simple example: function identity<T>(arg: T): T { return arg; }');
  orchestrator.transcriptManager.commitPartial();
  orchestrator.stateMachine.transition(VoiceEvent.RESPONSE_END);
  await sleep(200);

  const summary = await orchestrator.stop();
  console.log();
  log('✅', `Session: ${summary.turnCount} turns, ${summary.interruptionCount} interruption(s)`, C.green);
}

async function scenario3_midToolInterrupt() {
  header('SCENARIO 3: Mid-Tool Interrupt (Cancel In-Flight Tool)');
  log('📋', 'Tool is executing (600ms) → User changes intent → AbortController cancels tool');
  console.log();

  const client = new MockLiveClient();
  const driver = new MockAudioDriver();
  const orchestrator = new VoiceOrchestrator(client, driver);
  orchestrator.registerTool(readFileTool);

  orchestrator.on((event) => {
    if (event.type === 'stateChanged') {
      log('→', `State: ${stateLabel(event.state)}`);
    }
    if (event.type === 'interrupted') {
      log('⚡', `Interrupt handled in ${event.latencyMs}ms`, C.red);
    }
  });

  await orchestrator.start({ model: 'gemini-2.5-flash', apiKey: 'demo' });
  await sleep(100);

  // User asks
  log('🎤', 'User: "Read the config file"', C.cyan);
  orchestrator.stateMachine.transition(VoiceEvent.SPEECH_START);
  orchestrator.transcriptManager.startPartial('user');
  orchestrator.transcriptManager.appendToPartial('Read the config file');
  orchestrator.transcriptManager.commitPartial();
  orchestrator.endUserTurn();
  await sleep(200);

  // Model calls tool
  log('⚙', 'Model invokes read_file("/config.ts") — takes ~600ms...', C.yellow);
  const toolPromise = orchestrator.toolOrchestrator.executeBatch([
    { id: 'call-1', name: 'read_file', args: { path: '/config.ts' } },
  ]);

  // Wait 100ms then interrupt
  await sleep(100);
  log('🗣', '**USER INTERRUPTS** "Actually, read the test file instead"', C.red + C.bold);
  await orchestrator.interruptHandler.interrupt();

  // Wait for tool to finish (should be cancelled quickly)
  const startWait = Date.now();
  const results = await toolPromise;
  const cancelTime = Date.now() - startWait;

  if (results[0]?.wasCancelled) {
    log('🚫', `Tool cancelled in ~${cancelTime}ms (was going to take 600ms)`, C.yellow);
  } else {
    log('✅', 'Tool completed before interrupt reached it', C.green);
  }

  const summary = await orchestrator.stop();
  console.log();
  log('✅', `Session: ${summary.toolCallCount} tool call(s), ${summary.interruptionCount} interruption(s)`, C.green);
}

// ─── Main ───────────────────────────────────────────────────

async function main() {
  console.log();
  console.log(`${C.bold}${C.bgGreen} Voice Mode Orchestrator — Simulated Demo ${C.reset}`);
  console.log(`${C.dim}GSoC 2026 Project #11 — Hands-Free Multimodal Voice Mode${C.reset}`);
  console.log(`${C.dim}No API key required — all interactions are simulated${C.reset}`);
  console.log(`${C.dim}Author: Rithvickkr | github.com/Rithvickkr${C.reset}`);

  await scenario1_normalFlow();
  await sleep(500);

  await scenario2_bargeIn();
  await sleep(500);

  await scenario3_midToolInterrupt();

  console.log();
  console.log(`${C.bold}${C.bgGreen} All scenarios completed ✓ ${C.reset}`);
  console.log();
}

main().catch(console.error);

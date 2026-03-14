# Voice Mode Orchestrator — GSoC 2026 Prototype

> Proof-of-concept for [GSoC 2026 Project #11](https://github.com/google-gemini/gemini-cli/discussions/20145) — **Hands-Free Multimodal Voice Mode** for Gemini CLI.

**Author:** [Rithvickkr](https://github.com/Rithvickkr)

---

## What This Is

A standalone orchestration layer that turns Gemini CLI into a **real-time, hands-free voice coding partner**. This prototype proves the hard part: **orchestrating concurrent audio streams, tool execution, and interruptions** — not just piping audio through an API.

---

## Quick Start

```bash
# Install
npm install

# Run tests (~250 tests)
npm test

# Run simulated demo (no API key needed)
npm run demo

# Type check
npm run typecheck
```

---

## Architecture

```
VoiceOrchestrator (top-level)
├── StateMachine ─── 9-state FSM with pure resolve() function
├── TranscriptManager ─── Two-tier partial/committed transcript
├── InterruptHandler ─── Barge-in with AbortController + playback flush
├── ToolOrchestrator ─── Parallel tool execution with cancellation
├── SessionBridge ─── Context sync between text↔voice sessions
├── CircuitBreaker ─── Connection resilience (CLOSED/OPEN/HALF_OPEN)
├── ILiveClient ─── Live API WebSocket (BidiGenerateContent)
└── AudioDriver ─── Pluggable mic/speaker I/O
```

### State Machine (9 states)

```
                           CONNECTION_FAILED
                    ┌───────────────────────────────┐
                    │                               ▼
┌──────┐  CONNECT  ┌────────────┐  CONNECTED  ┌──────────┐  SPEECH_START
│ IDLE │──────────▶│ CONNECTING │────────────▶│ LISTENING │◄────────────┐
└──────┘           └────────────┘              └──────────┘             │
   ▲                                               │                    │
   │ DISCONNECT                              SPEECH_START               │
   │ (from any)                                    ▼                    │
   │                                        ┌──────────────┐           │
   │                                        │ SPEECH_DETECT │           │
   │                                        └──────────────┘           │
   │                                               │                    │
   │                                          SPEECH_END                │
   │                                               ▼                    │
   │                              TOOL_CALL ┌────────────┐ RESPONSE_END│
   │         ┌──────────────────────────────│ PROCESSING │────────────┘
   │         ▼                              └────────────┘
   │  ┌───────────────┐                          │
   │  │ TOOL_EXECUTING │◄─┐ (parallel)    RESPONSE_START
   │  └───────────────┘   │                      ▼
   │         │ TOOL_CALL ──┘               ┌──────────┐
   │         │                             │ SPEAKING  │
   │    BARGE_IN ──────────────────────────▶│          │
   │         │                             └──────────┘
   │         ▼                                   │
   │  ┌─────────────┐  RESUME_LISTENING    BARGE_IN
   │  │ INTERRUPTED  │────────────────────▶   │
   │  └─────────────┘                         ▼
   │                                    ┌─────────────┐
   │                   DISCONNECTED     │ INTERRUPTED  │
   │         ┌──────────────────────────└─────────────┘
   │         ▼
   │  ┌───────────┐  RECONNECT  ┌──────────────┐  RECONNECTED
   │  │  ERROR    │────────────▶│ RECONNECTING  │─────────────▶ LISTENING
   │  └───────────┘             └──────────────┘
   │                                    │
   │                           RECONNECT_FAILED
   └────────────────────────────────────┘
```

### Key Design Properties

- **`resolve()` is pure**: `(state, event) → nextState | null` — deterministic and trivially unit-testable
- **BARGE_IN** is valid from SPEAKING, TOOL_EXECUTING, and PROCESSING — interruption always works
- **DISCONNECT** is valid from any non-IDLE state — clean shutdown guaranteed
- **TOOL_CALL** from TOOL_EXECUTING is a self-transition — handles parallel tools from LiveAPI
- **Invalid transitions return null** — real-time systems must never throw on stale events

---

## Demo

```bash
npm run demo
```

Three scenarios demonstrating critical orchestration challenges:

1. **Normal flow** — LISTENING → PROCESSING → TOOL_EXEC → SPEAKING → LISTENING
2. **Barge-in** — Model speaking → user interrupts → playback stops, partial response committed with ✂ marker
3. **Mid-tool interrupt** — Tool executing (~600ms) → user changes intent → AbortController cancels in-flight tool

No API key needed — all interactions are simulated using MockLiveClient.

---

## Tests

```bash
npm test                    # All tests
npm run test:sm             # State machine (45+ tests)
npm run test:tm             # Transcript manager (38 tests)
npm run test:ih             # Interrupt handler (27 tests)
npm run test:to             # Tool orchestrator (34 tests)
npm run test:cb             # Circuit breaker (30 tests)
npm run test:sb             # Session bridge (18 tests)
npm run test:rf             # Response formatter (22 tests)
npm run test:lc             # Live client (30 tests)
npm run typecheck           # TypeScript strict mode
```

---

## How This Integrates into gemini-cli

See [`gemini-cli-integration.ts`](src/gemini-cli-integration.ts) for the complete mapping.

### Architecture mapping

```
Text mode (existing): GeminiClient → GeminiChat → sendMessageStream()
Voice mode (proposed): GeminiClient → VoiceOrchestrator → ILiveClient (WebSocket)
                                                        → AudioDriver (mic/speaker)
```

### Where files go in the monorepo

```
packages/core/src/voice/
├── types.ts                 ← State machine enums, audio interfaces
├── stateMachine.ts          ← 9-state FSM with pure resolve()
├── transcriptManager.ts     ← Two-tier transcript (partial/committed)
├── interruptHandler.ts      ← Barge-in coordination
├── toolOrchestrator.ts      ← Tool execution with cancellation
├── liveClient.ts            ← Live API WebSocket wrapper
├── sessionBridge.ts         ← Text↔voice context sync
├── circuitBreaker.ts        ← Connection resilience
├── responseFormatter.ts     ← ALREADY EXISTS in gemini-cli ✓
├── voiceOrchestrator.ts     ← Top-level orchestrator
└── drivers/
    ├── AudioDriver.ts       ← Interface
    ├── NaudiodonDriver.ts   ← Low-latency (N-API)
    └── SoxPipeDriver.ts     ← Zero-install fallback

packages/cli/src/
├── ui/commands/voiceCommand.ts    ← /voice slash command
├── ui/components/VoiceMode.tsx    ← Ink UI component
└── ui/hooks/useVoiceMode.ts       ← React hook
```

### What changes, what doesn't

- **ToolRegistry** → unchanged. Voice tools use the same `getToolSchemas()` for LiveAPI `FunctionDeclaration[]`
- **CoreEventEmitter** → extended with voice events (VoiceStateChanged, VoiceTranscript, etc.)
- **GeminiClient** → extended with `createVoiceSession()` method
- **BuiltinCommandLoader** → add voiceCommand to allDefinitions[]
- **settingsSchema** → extended with voice configuration section

---

## Protocol Decisions

| Decision | Rationale |
|---|---|
| `@google/genai` SDK `live.connect()` | Already a dependency (v1.30.0) in gemini-cli core |
| Server-side VAD (not client-side) | Live API handles VAD natively, no Silero/energy-threshold needed |
| `realtimeInput.audio` for continuous streaming | Enables barge-in detection — mic stays open during model output |
| `inputAudioTranscription` + `outputAudioTranscription` | Provides text transcripts for UI display and history sync |
| `gemini-2.5-flash-native-audio-preview` model | Required for native audio input/output (not transcription) |
| AbortController per tool call | Enables fine-grained cancellation on barge-in |
| CircuitBreaker for WebSocket | Prevents reconnection storms after network issues |

---

## License

Apache-2.0 — matching [gemini-cli](https://github.com/google-gemini/gemini-cli).

# Velora Relay

A cross-platform Velora.tv stream automation tool — the Velora-native alternative to streamer.bot.

Built with Electron + React. The app bundles a local Fastify agent that handles Velora OAuth, event processing, and all automation logic. The renderer communicates with the agent over localhost.

---

## Features

### Automation
- **Trigger Maps** — hierarchical trigger → action chains
- **Action types**: Send chat message, play sound, fire webhook, execute C# snippet
- **Event triggers**: Chat messages, follows, subscriptions, channel point redeems, and more

### Chat
- Live chat rail with real-time Velora chat via WebSocket
- Send messages, slash commands, moderation actions

### Bot AI
- Connect an LLM (OpenAI, Anthropic, Ollama, local) to respond in chat
- Wake word detection via Whisper.cpp or PicoVoice
- Voice command routing

### TTS
- Text-to-speech via browser overlay, local HTTP, or ElevenLabs
- PulseAudio/PipeWire output device selection

### Overlays
- Browser-source overlays served by the local agent
- Configurable alert overlays for events

### Stream Tools
- **Polls** — create and manage Velora polls
- **Giveaways** — start and draw giveaways from the app
- **Media manager** — upload and manage media and sound assets

### Appearance
- **Theme system** with live switching:
  - **Velora** (default) — warm dark amber
  - **Ocean** — blue-teal
  - **Midnight** — pure dark indigo
  - **Your Brand** — dynamically pulls your `profileTheme.accentColor` from your Velora profile

---

## Quick Start

```bash
cd Dev/apps/bot-electron
npm install
npm run dev
```

The app will launch and prompt you to sign in with your Velora account via OAuth.

---

## Building

### Linux (AppImage)
```bash
cd Dev/apps/bot-electron
npm run dist:linux
```

The AppImage lands in `release/` (for example `release/Velora-Bot_0.1.0_x86_64.AppImage`). To run it:
```bash
chmod +x release/Velora-Bot_0.1.0_x86_64.AppImage
./release/Velora-Bot_0.1.0_x86_64.AppImage
```

> **Note for Ubuntu 22.04+**: AppImages require FUSE2. Install with `sudo apt install libfuse2`, or run with `--appimage-extract-and-run`.

### Windows / macOS
```bash
npm run dist:win              # Windows installer + portable .exe in release/
npm run dist:mac              # macOS DMG/ZIP (Mac runner recommended)
```

Cross-platform builds from Linux require Wine (Windows) or a Mac runner (macOS). CI via GitHub Actions is recommended for public releases.

### Portable Release Guarantee
- Release scripts now fail fast if required bundled runtimes are missing (agent bundle, Whisper, Llama, Piper binaries, and built-in voices).
- This prevents shipping an AppImage/EXE that starts but has missing offline runtime features.

---

## Project Structure

```
Dev/
  apps/
    bot-electron/          # Electron app (main entry point)
      electron/            # Main process + preload
      src/                 # React renderer
        lib/               # API client, theme system, types, WebSocket
        pages/             # One component per tab (Automation, Commands, etc.)
        components/        # Shared UI components
    agent/                 # Standalone Fastify agent (development/testing)
    bot-electron/
      agent-bundle/        # Agent source bundled into the Electron app
```

---

## Voice Commands

Voice command support uses Whisper.cpp for transcription with optional PicoVoice wake word detection.

Configure in **Settings → Bot AI**:
- Set your wake words
- Choose detection engine (Whisper or PicoVoice)
- PicoVoice requires an access key and `.ppn` keyword file

---

## C# Action Support

Trigger type: `csharp.exec`

Requires `dotnet-script` or `csi`:
```bash
dotnet tool install -g dotnet-script
```

Configure in agent `.env`:
```
ENABLE_CSHARP_ACTIONS=true
CSHARP_TIMEOUT_MS=8000
```

---

## Authentication

Sign in via **Settings → Sign In To Velora** or on the login screen. OAuth tokens are stored locally in `agent-bundle/data/velora-auth.json`.

---

See [ARCHITECTURE.md](./ARCHITECTURE.md) for full technical documentation.


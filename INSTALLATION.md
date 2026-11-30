# Velora Bot Studio - Installation & Usage Guide

## Build from Source

Requirements:
- Linux
- Node.js 20+
- npm (for `npm exec`)
- Qt6 + CMake toolchain (required by native app)

```bash
git clone https://github.com/your-repo/velora-bot-studio.git
cd velora-bot-studio
npm exec --yes pnpm@9.15.0 install
npm run build:native
```

Built native binaries:
- `apps/studio-native/build/loralin-studio`
- `apps/studio-native/build/loralin`

## Run Studio App

```bash
npm exec --yes pnpm@9.15.0 run:studio
```

## Run Bot-Only App

```bash
npm exec --yes pnpm@9.15.0 run:bot
```

Runtime dependencies:
- Agent API on `http://localhost:4317`

## First Launch Checklist

1. Confirm health endpoint responds: `http://localhost:4317/health`
2. Open Settings and connect Velora auth if needed.
3. Create an action and trigger map.
4. Trigger an event and verify logs update.

## Troubleshooting

### Blank window

- Ensure your desktop session supports Qt OpenGL widgets.
- Try launching from terminal and inspect logs.

### Agent unavailable

- Check `http://localhost:4317/health`.
- Ensure port `4317` is not already used.

### Enable native logging

Run the binary directly from terminal to view startup logs.

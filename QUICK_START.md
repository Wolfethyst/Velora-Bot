# Quick Start - Velora Bot Studio

## Run in Development

```bash
# From repository root
npm exec --yes pnpm@9.15.0 install
npm exec --yes pnpm@9.15.0 build:native
npm exec --yes pnpm@9.15.0 run:studio
```

What starts:
- Native Qt desktop app (`LoraLin Studio`)
- Agent API at http://localhost:4317

## Run Bot-Only App

```bash
# From repository root
npm exec --yes pnpm@9.15.0 run:bot
```

## Common Commands

```bash
# Type checking
npm run typecheck

# Workspace tests
npm run test

# Build only studio variant
npm run build:studio

# Build only bot variant
npm run build:bot
```

## If the App Doesn't Connect

1. Verify agent health at http://localhost:4317/health.
2. Restart from repo root: `npm exec --yes pnpm@9.15.0 run:studio`.
3. Ensure no other local process is bound to port `4317`.

## Notes

- This project now uses native Qt desktop apps only.

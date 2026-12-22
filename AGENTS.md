# Plotline

A local Electron app for tracking money and planning a whole life of it. Nothing is hosted.

## Shape

- `src/shared/types.ts` is the contract between the two processes. Money is integer cents, money in is positive.
- `src/shared/plan.ts` holds the life plan types. Plan money is dollars.
- `src/shared/project.ts` and `tax.ts` are pure functions with no I/O.
- `src/main` owns SQLite (`node:sqlite`), Plaid and secrets. It implements `ApiHandlers`.
- `src/renderer/src` is React. Pages read with `useApi('method', ...input)` and write with `useChange('method')`. Shared pieces come from `@ui`. Styles live in `theme.css` plus one css file per page when it needs one.

## Rules

- Plaid keys are read from `.env`, which may hold production keys. Scripts must start the app through `scripts/sandbox-folder.mjs`, which only uses `.env.sandbox`. Never print, log or commit them. Access tokens are encrypted before they are stored.
- Screen text follows pstack's `unslop` skill: plain words, sentence case, no dashes as punctuation, no filler.
- Colors, radii and chart colors come from the variables in `theme.css`. Both themes must work.
- No comments that restate the code.

## Checks

`npm run typecheck`, `npm test`, `npm run build`, then `node scripts/shots.mjs [page ...]` to see the built app with demo data.

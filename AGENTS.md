# Plotline

A local Electron app for tracking money and planning a whole life of it. Nothing is hosted.

## Shape

- `src/shared/types.ts` is the contract between the two processes. Money is integer cents, money in is positive.
- `src/shared/plan.ts` holds the life plan types. Plan money is dollars.
- `src/shared/project.ts` and `tax.ts` are pure functions with no I/O.
- `src/main` owns SQLite, Plaid and secrets. It implements `ApiHandlers`.
- `vault.ts` holds the one key everything on disk is encrypted with. `db.ts` opens encrypted SQLite and encrypts older files in place. `backup.ts` makes and reads backups.
- `transactions.ts` has the one filter (`where`) that Transactions, `reports.ts` and exports share. A report opens transactions with `counted`, so both always add up to the same total.
- `src/renderer/src` is React. Pages read with `useApi('method', ...input)` and write with `useChange('method')`. Shared pieces come from `@ui`. Styles live in `theme.css` plus one css file per page when it needs one.

## Rules

- Plaid keys are read from `.env`, which may hold production keys. Scripts must start the app through `scripts/sandbox-folder.mjs`, which only uses `.env.sandbox`. Never print, log or commit them. Access tokens are encrypted before they are stored.
- Anything about the owner goes in the encrypted database or settings, never in `localStorage` or a plain file. A new file the app writes must match `OWN_FILE` in `core.ts`, or deleting everything will miss it.
- Installed builds have no debugger. Test one with `drive-security.mjs --exe=`.
- Screen text follows pstack's `unslop` skill: plain words, sentence case, no dashes as punctuation, no filler.
- Colors, radii and chart colors come from the variables in `theme.css`. Both themes must work.
- No comments that restate the code.

## Checks

`npm run typecheck`, `npm test`, `npm run build`, then `node scripts/shots.mjs [page ...]` to see the built app with demo data. `node scripts/drive-reports.mjs` clicks through Reports and checks every total against the transactions it opens.

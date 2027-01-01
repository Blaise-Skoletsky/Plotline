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

- Plaid keys are typed in Settings and stored in the encrypted settings file. `plaid-keys.ts` still reads the plain `.env` that versions before 0.4 used, once, to move them over. Never print, log or commit keys. Access tokens are encrypted before they are stored.
- Scripts must start the app through `scripts/sandbox-folder.mjs`, which only uses the sandbox keys in `.env.sandbox`. `.env.example` shows its shape.
- Plaid's Trial plan allows 10 connections ever, so nothing may exchange a public token for a real bank without the owner asking. `plaid.ts` checks for a duplicate before the exchange.
- Anything about the owner goes in the encrypted database or settings, never in `localStorage` or a plain file. A new file the app writes must match `OWN_FILE` in `core.ts`, or deleting everything will miss it.
- Installed builds have no debugger. Test one with `drive-security.mjs --exe=`.
- Screen text follows pstack's `unslop` skill: plain words, sentence case, no dashes as punctuation, no filler.
- Colors, radii and chart colors come from the variables in `theme.css`. Both themes must work.
- No comments that restate the code.

## Checks

`npm run typecheck`, `npm test` and `npm run build` come first. The scripts below use the built app. They need `.env.sandbox`, which keeps real keys out. Those with a star also talk to Plaid's sandbox.

```
node scripts/shots.mjs [page ...]                 screenshots of every page, in .shots
node scripts/drive-daily.mjs --out=out            categories, rules, recurring, splits, accounts by hand
node scripts/check-analysis.mjs --out=out         that reports, cash flow and budgets agree
node scripts/drive-reports.mjs                    filters, totals against the transactions they open, exports
node scripts/drive-plan.mjs                       home equity and simulated futures on the life plan
node scripts/drive-refresh.mjs                    refreshes by itself on opening and every 3 hours
node scripts/drive-security.mjs                   password, lock and delete, and that nothing readable is on disk
node scripts/drive-keys.mjs                     * entering Plaid keys, and moving older ones over
node scripts/live-check.mjs --out=out           * a sandbox bank, checked in detail
node scripts/drive-live.mjs                     * connects a sandbox bank through the screen
node scripts/drive-oauth.mjs                    * signs in to a sandbox bank on the bank's own page, in Chrome
```

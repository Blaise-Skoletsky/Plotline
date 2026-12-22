# Plotline

A finance app that runs on your own computer. It tracks your money through Plaid and draws the rest of your life from it.

## Run it

```
npm install
npm run dev
```

It opens on demo data. Settings switches to your own data, and Accounts connects a bank.

`npm run package` makes a Windows installer in `release/` and moves older ones to `release/archive/`.

## Plaid keys

Copy `.env.example` to `.env` and fill in the client ID and secret from [the Plaid dashboard](https://dashboard.plaid.com/developers/keys). Git ignores `.env`. Set `PLAID_ENV` to `production` for real banks. The installed app reads `.trading-guidebook\.env` in your user folder instead.

The sandbox has made-up banks only. On Plaid's page, sign in with `user_good` and `pass_good`. Sandbox banks are kept in `sandbox.db` and real ones in `live.db`, so they never mix.

The scripts below only ever use sandbox keys. Put those in `.env.sandbox`, which Git also ignores.

## Where your data is

In `.trading-guidebook` in your user folder. Demo data and your own data are separate SQLite files. Bank logins are encrypted with your Windows account. Nothing is uploaded anywhere.

## Check it

```
npm run typecheck
npm test
npm run build
node scripts/shots.mjs        screenshots of every page, in .shots
node scripts/drive-daily.mjs --out=out
node scripts/check-analysis.mjs --out=out
node scripts/drive-plan.mjs   home equity and simulated futures on the life plan
node scripts/drive-live.mjs   connects a sandbox bank through the screen
node scripts/drive-oauth.mjs  signs in to a sandbox bank on the bank's own page, in Chrome
```

`AGENTS.md` explains how the code is laid out.

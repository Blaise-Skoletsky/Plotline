# Plotline

A free personal finance app for Windows that keeps your data on your own computer. It brings in your accounts through [Plaid](https://plaid.com), sorts your spending, and plans the rest of your life from it.

There is no Plotline account, subscription, server, ads or tracking.

![Home, with net worth, spending and bills](docs/home.png)

| | |
|---|---|
| ![A life plan with retirement, a house and children](docs/plan.png) | ![Spending by category for each month](docs/reports.png) |
| ![Monthly budgets](docs/budget.png) | ![Investments and holdings](docs/investments.png) |

The pictures show the made-up person from the demo.

## What it does

- **Accounts and net worth** in one place, with balances from banks, cards, loans and investments. You can add a house, a car or a loan by hand.
- **Transactions** sorted into categories, with your own rules, tags, notes and splits.
- **Reports and cash flow** that show where money goes, and export to a picture or a spreadsheet.
- **Budgets, bills, goals, debts and a tax estimate.**
- **A life plan** that draws your net worth year by year, so you can try things like a house, children, a new job or retiring early.

## Before you start

- It runs on Windows 10 and 11, and connects to US banks.
- You need your own free Plaid account, which is open to people in the US and Canada. Setting it up takes a few minutes, and Plaid has to approve it.
- **Plaid's free Trial plan allows 10 bank connections in total.** Removing a bank does not give one back, so connect the ones that matter most first. Plotline warns you before it uses one.
- You can look around with the demo data first. It needs no Plaid account.

## Install it

1. Download the newest `Plotline Setup` file from [Releases](https://github.com/Blaise-Skoletsky/Plotline/releases). If the page is empty, the first download is not out yet, and you can [build it yourself](#build-it-yourself).
2. Open the file. Windows may say "Windows protected your PC", because the installer is not signed by a registered publisher. If you got the file from the page above, choose **More info**, then **Run anyway**.
3. Plotline opens on demo data.

## Connect your banks

1. [Make a Plaid account](https://dashboard.plaid.com/signup) and confirm your email.
2. [Ask for the Trial plan](https://dashboard.plaid.com/trial-plan). It is free and works with real banks. The Sandbox that every account starts with only has made-up ones.
3. [Open your keys](https://dashboard.plaid.com/developers/keys) and copy the client ID and the **Production** secret.
4. In Plotline, open **Settings**, paste both under **Plaid keys**, and choose **Check and save**.
5. Choose **Connect a bank**. Plaid opens in your browser, where you sign in to your bank.

Do not share your Plaid secret or put it in a bug report.

If a bank stops updating, choose **Sign in again** next to it. Do not remove it and add it back, because that uses another connection.

## Your data

- Everything is stored in `.trading-guidebook` in your Windows user folder, and encrypted. That includes your Plaid keys.
- The files only open under your Windows account. If you lose that account, the data is gone, so save a backup in Settings.
- You can add a password in Settings. Nobody can recover a forgotten one.
- Plotline only talks to Plaid. It can read balances and transactions. It cannot move money.
- You type your bank password on a Plaid or bank page, and Plotline never sees it. Plaid handles your bank data under [its own privacy policy](https://plaid.com/legal/#consumers).
- **Delete everything** in Settings disconnects your banks and erases it all.

Uninstalling the app leaves your data where it is, so use **Delete everything** first if you want it gone.

## Good to know

Plotline is a personal project, not a company. Its numbers, tax estimates and life plans can be wrong. They are not financial, tax or legal advice. It has no connection to Plaid or to any bank.

Found a problem? [Open an issue](https://github.com/Blaise-Skoletsky/Plotline/issues), and leave out account numbers, balances and keys.

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```
git clone https://github.com/Blaise-Skoletsky/Plotline
cd Plotline
npm install
npm run dev
```

`npm run package` makes a Windows installer in `release/`. `npm run typecheck` and `npm test` check your changes. [AGENTS.md](AGENTS.md) explains how the code is laid out and lists the other checks.

## License

[MIT](LICENSE). You can use it, change it and share it.

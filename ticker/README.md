# Ticker

Scheduled prompts for a Pi Roam session's own agent. The ticker is a thing (`ticker.tick`) in a session;
the agent parks on `ticker__tick__wait` until the next run, does the prompt, and waits again.

The full documentation — install, use, agent tools, limits, development — is in the
[repository README](../README.md). How to write prompts an agent actually follows is in
[docs/writing-ticker-prompts.md](docs/writing-ticker-prompts.md) (agents read it as
`ticker:writing-ticker-prompts`).

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`npm run test:page` runs the view in a page of a real browser: it needs Chrome or Chromium (`CHROMIUM_BIN` names one it
doesn't find by itself).

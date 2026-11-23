# Contributing to Mirage Labs

Thanks for helping. A few things keep the project easy to work on.

## Set up

```bash
npm install
npm run demo      # simulation mode: no model calls
```

## Before you open a pull request

```bash
npm test          # must pass; tests never call a model
npm run typecheck
npm run build
```

- Keep changes small and focused, one idea per pull request.
- Add a test for new logic in `test/`. Tests use `node:test` and must not call a model or the network.
- Match the surrounding code: plain JavaScript on the server, TypeScript + React in `client/`, comments that say why.
- Anything that sends, spends, publishes or deletes must wait for the user's approval. Pull requests that remove an approval step will not be merged.
- Never commit `data/`, `.env` files, tokens or screenshots with personal data.

## Reporting bugs

Open an issue with what you did, what you expected, what happened, and the version (`git rev-parse --short HEAD`). Leave out anything private: transcripts, tokens, email addresses.

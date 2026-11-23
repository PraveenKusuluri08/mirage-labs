# Security

Mirage Labs runs agents that can read and write files and run commands on your machine, so security reports matter.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability). You will get a reply within a week.

## What counts

- A way for a web page, another device or a model's output to act without the user's approval (send, spend, publish, delete).
- Escaping a job's folder, the share roots, or the 127.0.0.1-only listener.
- Leaking tokens, keys, transcripts or files.

## How the app is meant to be safe

- The server listens on 127.0.0.1 unless remote access is turned on; paired devices need a token.
- Mutating requests need the `X-Office-Request: 1` header; cross-site origins are refused.
- Secrets live in the macOS Keychain, not in `data/` or prompts.
- Agents work inside `~/Mirage Labs/<job>/`; the harness's tools refuse paths outside it.

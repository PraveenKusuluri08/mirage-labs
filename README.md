# Mirage Labs — Agent Office

A multi-agent "company" in an open-air desert office. You are the CEO: give the Manager a task and watch the animated agents plan, design, research, build, review and report back — or ask the Personal Assistants to check Gmail and fill a shopping cart. Every agent is a headless [Claude Code](https://docs.claude.com/en/docs/claude-code) session, so the work runs on your own Claude subscription.

## Run it

```bash
cd agent-office
npm install
npm run dev        # http://127.0.0.1:5173
npm run demo       # same, but starts in simulation mode (no Claude calls)
```

Requirements: Node 20+ and the `claude` CLI signed in (`claude auth login`). Use `npm run build && npm start` to serve the built app from http://127.0.0.1:4317.

## How the company works

| Team | People | Does |
| --- | --- | --- |
| Leadership | Elena (COO), Arjun (CTO), Victor (Chief Data Officer) | Answer your status questions; Maya reports to Elena, the Data Center to Victor |
| Data Center | Dev (Data Center Engineer) | Knows what every mission stored; ask him about your data |
| Management | Maya (Manager) | Plans and staffs every request, answers quick questions herself, writes the CEO briefing |
| Research Lab | Ravi (lead), Lena, Omar, Zara | Web / deep research, comparisons, data analysis |
| Design Studio | Noah (architect), Mei (UX/UI) | Blueprints: page wireframes + visual style for websites/apps, architecture for AI agents |
| Execution Floor | Sofia (lead), Kenji, Aisha | Writes code and files, runs commands |
| Quality Desk | Diego | Verifies deliverables |
| Docs Studio | Priya | Polished reports and documentation |
| Personal Assistants | Nora (lead), Leo (email), Ava (shopping) | Gmail and shopping for you, with explicit approval before send or checkout |

1. Your request goes to **Maya**. Quick questions she answers in one call. Otherwise she plans assignments with dependencies and picks the fewest people for each.
2. For websites, apps and AI agents, the **Design Studio** produces a blueprint (wireframes of each screen, or an architecture diagram). You review it on the right: **Approve & build**, or request changes and they revise it.
3. Teams work in parallel where possible. Results flow to whoever depends on them (research → design → execution → QA). An engineer who is missing facts can ask the Research Lab mid-task.
4. Agents leave each other notes (`@Name: …`). These show up as conversations and reach the teammate's next task.
5. Maya writes your briefing (skipped when one person did the whole job).

In the office, people walk over to each other for hand-offs and chats, and idle staff take coffee breaks. Click the sun or moon (or ☀️/🌙 in the header) to switch between day and night. Click anyone to see what they're doing now, their steps in plain English, results, conversations and history.

## Models and cost

Pick a **cost mode** and a **model** right under the command bar for each mission. Every mission keeps the settings it started with.

| Mode | Planning | Work | People per team |
| --- | --- | --- | --- |
| Economy | haiku | haiku | 1 |
| Balanced (default) | haiku | sonnet | up to 2 |
| Quality | sonnet | opus | up to 3 |

Settings lets you override the planning and worker models, set a model per team, add custom model names, and **Test** any model with one tiny call. The aliases offered (`haiku`, `sonnet`, `opus`, `fable`) are the ones the installed Claude Code CLI recognises; whether your plan allows each one is what Test checks. Each task records the exact model it used.

Why it's cheaper and faster than v1:
- Maya staffs teams directly, so there are no separate team-lead planning or consolidation calls.
- Planning uses a small model at low effort.
- Lean prompts replace Claude Code's large default system prompt, MCP servers and skills (except in Quality mode).
- Work stops early on simple tasks.

The "$" shown is Claude Code's API-equivalent estimate. On a subscription it counts against your plan's usage limits; you aren't charged per call.

## Claude and ChatGPT

Settings → **Accounts**. Choose **Claude subscription** or **ChatGPT subscription**.

Claude uses the `claude` CLI (`claude auth login`). ChatGPT uses the [Codex CLI](https://github.com/openai/codex) (`npm i -g @openai/codex`, then `codex login` and **Sign in with ChatGPT**). That uses your Plus, Pro, Business, or Enterprise plan. API keys are ignored unless you set `OFFICE_ALLOW_API_KEY=1`.

On ChatGPT, cost modes only change effort. The model is whatever your Codex login uses, unless you set a custom model name. Claude model names (haiku, sonnet, opus) are not sent to Codex. Shopping that drives Chrome stays on the Claude engine.

## Claude accounts

Settings → Claude accounts. The default account is whatever `claude` on this machine is logged into. "Add account" creates another Claude Code config directory (under `data/claude-accounts/`) that you sign in with a different subscription. Tick **Rotate** to spread tasks across signed-in accounts; an account that hits its usage limit is skipped automatically. `ANTHROPIC_API_KEY` is ignored so runs always use the subscription login (set `OFFICE_ALLOW_API_KEY=1` to keep it).

## Personal assistants (email & shopping)

Nora, Leo and Ava sit on **7F Concierge & Café**. Tell Maya things like “check my emails” or “order Thai from DoorDash” and she routes to this team instead of Research/Execution.

| Person | Does | Hard stop |
| --- | --- | --- |
| Leo | Read, search, summarize, draft Gmail | **Every send waits for you** |
| Ava | Fill Amazon / DoorDash carts in Chrome | **Checkout waits, with the total shown** |
| Nora | Mixed personal requests | She does not send mail or spend money herself |

**Gmail:** Settings → Personal assistant. Paste your address and a Google [app password](https://myaccount.google.com/apppasswords) (2-step verification on). The password is stored only in the Mac Keychain (`mirage-office-gmail`), never in `data/` or prompts. Leo talks to Gmail over IMAP/SMTP.

**Shopping:** Ava uses Claude in Chrome. She may add items to a cart. She must call `purchase_request_approval` with merchant, items and the exact total **before** any pay click. If you decline, or the cart is over today's spending cap (default $100), she empties the cart and stops. Approvals are **Mac only** — a paired phone can see them, not confirm them.

Simulation mode fakes an inbox and a cart so you can try the approval UI without touching Gmail or paying anyone.

## Ask any agent

Click a person and use **Ask <name>** to message them directly. Each question is one small Claude call (Haiku, low effort, short prompt); the person works at their desk while answering, and the Q&A is kept in their history. Leadership and other staff get a summary of recent missions. **Dev** in the Data Center can also read, search and list files in `~/Mirage Labs` (read-only tools, never `data/`).

The **Data center** KPI in the header opens storage per mission, recent and largest files, Claude calls and models used (computed from disk, no Claude call; also at `GET /api/datacenter`) with an "Ask Dev" chat.

## Phone & remote access

Settings → **Phone & remote access** (off by default).

1. Turn on **Allow paired devices on my network**. The server keeps listening on 127.0.0.1 and additionally listens on 0.0.0.0:4317; the page lists the Mac's addresses.
2. Click **Pair a device**, then scan the QR code with the phone (or open the address and type the 6‑digit code). Codes last 5 minutes and work once.
3. The phone gets a phone layout: Office (live status list, or the 2D office), Mission, Team (ask agents), Files and Chat.

Phones use the built app, so run `npm run build` (port 5173 is only for the Vite dev server on the Mac).

Per device you choose what it may do: **missions** (send, approve blueprints, stop), **ask agents**, and access per shared folder. By default, missions sent from a phone wait in *Waiting for Mac approval* until you approve them on the Mac. Settings, accounts, remote access, devices and permissions can only be changed on the Mac itself. Revoke a device at any time.

**Away from home:** install [Tailscale](https://tailscale.com/download) on the Mac and the phone and open the Mac's Tailscale address (100.x.x.x). Tailscale traffic is encrypted. Plain Wi‑Fi/LAN HTTP is **not encrypted**, so use it only on networks you trust, and never forward the port on your router.

## File sharing

The **Files** view (header → Files, or the Files tab on the phone) browses the folders the Mac shares:

- **Agent workspace** (`~/Mirage Labs`): read-only by default. This folder is outside the project.
- **Mirage Shared** (`~/Mirage Shared`, created when first used): read & write, used as an inbox.
- Add more folders in Settings. The disk root, your home folder, `~/.ssh`, `~/Library/Keychains`, `~/.claude`, `~/.aws`, `~/.gnupg`, `~/.config` and the office's `data/` folder (or any folder containing them) can't be shared.

You can download, upload (raw request body, 200 MB limit), create folders and delete files or empty folders in read & write folders. **→ Mission** copies a file into the active mission's `inbox/` folder. All file activity is logged in Settings.

## Security model

- Loopback requests (Host `localhost`/`127.0.0.1`) are the trusted Mac. Every other request needs a paired device token, and is refused outright while remote access is off.
- Device tokens are 32 random bytes, sent as an `HttpOnly; SameSite=Strict` cookie. Only their SHA-256 hash is stored (`data/devices.json`, mode 600).
- Pairing allows 5 attempts per minute per IP, and a code locks after 5 wrong tries.
- Requests from other sites are rejected: the Origin must match the Host, and every mutating API call needs an `X-Office-Request: 1` header.
- File paths are resolved against the share root and checked again after following symlinks. `..` segments and symlinked entries are refused. Downloads are always sent as attachments with a sandbox CSP.

## Safety

- Agents work inside `~/Mirage Labs/<mission>/`. With "Confine file tools" on (default), Claude Code runs in restricted mode so file tools stay inside that folder. Set `OFFICE_WORKSPACE` to use a different folder.
- Execution and QA can run shell commands (Bash) unless you turn that off. Bash is not sandboxed. This is why remote devices need pairing and, by default, Mac approval.
- With remote access off, the server only listens on 127.0.0.1.

`data/` (history, settings, extra account logins, paired devices) is git-ignored. Mission files live in `~/Mirage Labs`, not in this repo.

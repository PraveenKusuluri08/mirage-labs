# Showcase clips

Everything here was recorded from a clean demo copy of the app (`~/mirage-demo`), with a fictional Careers
profile, real model runs and no personal data on screen.

| Clip | What it shows | Script time |
|---|---|---|
| `02-office.webm` | The 3D tower, the 2D office, the team | 0:12 |
| `01-brief.webm` | Six words, the "what I understood" sheet, the details step, Maya starting | 0:25 to 1:10 |
| `03-build.webm` | The real build, 3 to 4 minutes real time: plan, skills, approval, squads. Speed up 8x. | 1:10 to 1:50 |
| `04-site-desktop.webm`, `04-site-phone.webm` | The finished shop, scrolling with its animations | 1:30 |
| `05-test.webm` | Test the site: checks, slow-connection time, QR code for the phone | 1:50 |
| `06-careers.webm` | The Careers desk (fictional profile): score, report, Apply, tailored CV | 2:30 |
| `07-usage.webm` | Money, plan limits, tokens, context window | 2:30 |
| `08-skills.webm` | The skills library and a skill's real contents | 1:10 |

Not recorded here, on purpose: the **real phone** (film it yourself), the **Deploy click** (it publishes a public
site, so do it when you decide), and the voiceover.

## Re-record

```bash
bash docs/showcase/start-demo.sh                 # clean demo office on http://localhost:4400
node docs/showcase/record/clips.mjs skills careers office
node docs/showcase/record/clips.mjs brief        # starts a real build (about $0.60)
node docs/showcase/record/clips.mjs build site test usage
node docs/showcase/record/probe.mjs docs/showcase/clips/05-test.webm 5 20   # save still frames to check a clip
```

Clips are VP9 WebM at 1920x1080. Drag them into CapCut or DaVinci Resolve, or convert with `ffmpeg -i in.webm out.mp4`
once ffmpeg is installed. The `clips/` folder is git-ignored because of its size.

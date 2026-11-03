#!/bin/bash
# Starts a clean second copy of Mirage Labs for recording: its own data, its own job folder, a fictional
# Careers profile, no keychain, no remote access. Your real office on port 4317 is not touched.
# Run:  bash docs/showcase/start-demo.sh      (then open http://localhost:4400)
cd "$(dirname "$0")/../.."
BASE="$HOME/mirage-demo"
[ -d "$BASE/data" ] || node docs/showcase/seed-demo.mjs
npm run build --silent
OFFICE_DATA="$BASE/data" OFFICE_WORKSPACE="$BASE/workspace" CAREER_OPS_DATA_DIR="$BASE/career-ops-data" \
  OFFICE_NO_KEYCHAIN=1 PORT=4400 exec node server/index.js

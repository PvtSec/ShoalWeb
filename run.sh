#!/usr/bin/env bash
# shoalweb manager — build, start, stop, logs, import boards, backup, clean.
# Usage: ./run.sh <command>   (run with no args for help)
set -euo pipefail
cd "$(dirname "$0")"

BASE_URL="http://${BIND_ADDR:-127.0.0.1}:${PORT:-8080}"

help() {
  cat <<'EOF'
shoalweb run.sh — manage the stack

  up            build (if needed) + start all services in background
  build         (re)build images only
  start         start existing containers (no build)
  stop          stop the stack (data volume + tracker.json preserved)
  restart       stop + start
  status        container state + live job/company stats
  logs [svc]    follow logs (svc: backend|worker|discovery|db|frontend, default = all)
  stats         API stats snapshot (jobs, companies, boards)
  refresh       ask the worker to re-fetch hot boards now (POST /api/refresh)
  import [csv]  live-verify + import boards from a CSV (default: data/job_auto_boards.csv)
                resumable — re-runs only probe unverified boards
  discover      one-shot company discovery run (grows the registry; also runs daily in background)
  backup        pg_dump the database to data/backups/shoalweb-<ts>.dump
  clean         stop + DELETE the database volume (tracker.json survives; prompts)
  url           print the dashboard URL
EOF
}

api() { curl -fsS "$BASE_URL/api/$1" 2>/dev/null || echo "(API not reachable — is the stack up? ./run.sh status)"; }

case "${1:-help}" in
  up)       docker compose up -d --build ;;
  build)    docker compose build ;;
  start)    docker compose start ;;
  stop)     docker compose stop ;;
  restart)  docker compose restart ;;
  status)   docker compose ps; echo; echo "— stats —"; api stats ;;
  logs)     shift; docker compose logs -f "${1:-}" ;;
  stats)    api stats ;;
  refresh)  curl -fsS -X POST "$BASE_URL/api/refresh" && echo || echo "(API not reachable)" ;;
  import)
    csv="${2:-data/job_auto_boards.csv}"
    [ -f "$csv" ] || { echo "CSV not found: $csv"; exit 1; }
    docker compose run --rm --no-deps \
      -v "$(pwd)/$csv":/import.csv:ro -v "$(pwd)/config":/app/config:ro \
      discovery python -m app.import_companies /import.csv
    ;;
  discover) docker compose run --rm --no-deps discovery python -m app.discover ;;
  backup)
    ts=$(date +%Y%m%d-%H%M%S)
    docker compose exec -T db pg_dump -U shoalweb -d shoalweb -Fc \
      > "data/backups/shoalweb-$ts.dump" && echo "wrote data/backups/shoalweb-$ts.dump"
    ;;
  clean)
    echo "This DELETES the PostgreSQL volume (all discovered jobs). tracker.json survives."
    read -r -p "Type 'yes' to continue: " a; [ "$a" = "yes" ] || { echo "aborted"; exit 1; }
    docker compose down -v
    ;;
  url)      echo "$BASE_URL" ;;
  *)        help ;;
esac

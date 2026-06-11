#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if [ ! -d ".venv" ]; then
  python3 -m venv .venv
fi

source .venv/bin/activate
pip install -r requirements.txt

export PORT="${PORT:-8899}"
export SUNO_API_KEY="${SUNO_API_KEY:-}"

echo "🚀 启动 Bilibili Beats 服务..."
echo "📍 页面: http://localhost:${PORT}"
python server/app.py

#!/bin/bash
# Run the developer workspace without Docker. Optional MLX chat is Apple Silicon only.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$PWD
cache="$root/.cache/knowledgeforge"
port=${KF_UI_PORT:-3001}
mkdir -p "$cache"

if [[ ${1:-} != "" && ${1:-} != "--local-chat" ]]; then
  echo "Usage: scripts/run-local.sh [--local-chat]" >&2
  exit 2
fi
if [[ ! -x .venv/bin/python ]]; then uv venv --python 3.11 .venv; fi
uv pip install --python .venv/bin/python -r sources/Api/requirements.txt
if [[ ! -x sources/UI/node_modules/.bin/vite ]]; then (cd sources/UI && npm ci); fi

children=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${children[@]:-}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
wait_for_service() {
  local url=$1 pid=$2
  for i in {1..120}; do
    kill -0 "$pid" 2>/dev/null || return 1
    if curl --silent --fail --max-time 1 "$url" >/dev/null; then return; fi
    sleep 0.5
  done
  echo "Service failed to start at $url" >&2
  return 1
}

if [[ ${1:-} == "--local-chat" ]]; then
  if [[ $(uname -sm) != "Darwin arm64" ]]; then
    echo "Use a local OpenAI-compatible provider on this platform." >&2
    exit 2
  fi
  model="$cache/chat-model"
  mlx="$cache/mlx-env/bin"
  if [[ ! -x $mlx/python ]]; then uv venv --python 3.11 "$cache/mlx-env"; fi
  uv pip install --python "$mlx/python" mlx-lm==0.32.2
  if [[ ! -s $model/model.safetensors || ! -s $model/tokenizer.json ]]; then
    "$mlx/hf" download mlx-community/Qwen2.5-1.5B-Instruct-4bit --local-dir "$model" --exclude '*.py'
  fi
  HF_HUB_OFFLINE=1 "$mlx/mlx_lm.server" --host 127.0.0.1 --port 19235 --model "$model" &
  children+=("$!")
  wait_for_service http://127.0.0.1:19235/v1/models "$!"
  export LLM_PROVIDER=lmstudio LLM_BASE_URL=http://127.0.0.1:19235/v1 LLM_MODEL=default_model
  export OPENROUTER_API_KEY=""
fi

(cd sources/Api && exec "$root/.venv/bin/python" run_local.py) &
children+=("$!")
wait_for_service http://127.0.0.1:8000/api/v1/health/ready "$!"
(cd sources/UI && exec node_modules/.bin/vite --host 127.0.0.1 --port "$port" --strictPort) &
children+=("$!")
wait_for_service "http://127.0.0.1:$port/workspace" "$!"
echo "KnowledgeForge workspace at http://127.0.0.1:$port/workspace"
wait "$!"

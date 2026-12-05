#!/usr/bin/env bash
set -eu

repo_dir=$(cd "$(dirname "$0")/.." && pwd)
test_dir=$(mktemp -d)
trap 'rm -rf -- "$test_dir"' EXIT
runtime_dir="$test_dir/runtime"
mkdir -p "$runtime_dir" "$test_dir/workspace"

if [[ -n "${OMD_E2E_PROVIDER_PATCH:-}" ]]; then
  # Resolve the opt-in provider overlay before changing directories.
  OMD_E2E_PROVIDER_PATCH=$(node -p 'require("node:path").resolve(process.argv[1])' "$OMD_E2E_PROVIDER_PATCH")
  export OMD_E2E_PROVIDER_PATCH
fi

cd "$repo_dir"
target=$(node -p "require('./package.json').engines.dsh")
archive=$(npm pack --silent --pack-destination "$test_dir")
npm install --prefix "$runtime_dir" --no-save --no-package-lock --no-audit --no-fund \
  "@deepseek-ai/dsh@$target" "@deepseek-ai/dsh-app-boot@$target"
cp scripts/check-web-presets.mjs scripts/check-native-read.mjs scripts/fixture-model.mjs "$runtime_dir/"

export DSH_HOME="$test_dir/dsh-home" DSH_TELEMETRY_DISABLED=1
cd "$test_dir/workspace"
dsh="$runtime_dir/node_modules/.bin/dsh"
test "$("$dsh" --version)" = "$target"
"$dsh" plugin --profile web add "$test_dir/$archive"
# Web startup writes its temporary login URL to stdout. Checks use stderr.
node "$runtime_dir/check-web-presets.mjs" > /dev/null

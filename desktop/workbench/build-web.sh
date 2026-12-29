#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
# Keep the development server, .next/dev, and local credentials out of the build.
stage=$(mktemp -d "$PWD/build/web.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
export NEXT_TELEMETRY_DISABLED=1 WHYBOARD_DESKTOP_BUILD=1
(
  cd ../web
  cp -R app components lib public package.json pnpm-lock.yaml next.config.ts next-env.d.ts postcss.config.mjs tsconfig.json whyboard.config.ts "$stage/"
  mkdir "$stage/scripts"
  cp scripts/{recognize_pdf.py,recognize_pdf.swift,material_markdown.py} "$stage/scripts/"
  cp -cR node_modules "$stage/"
  cd "$stage"
  # Only the website ships the dashboard. Old root links redirect to /learn.
  rm app/page.tsx
  node node_modules/next/dist/bin/next build --webpack
  cp -R public .next/standalone/
  cp -R .next/static .next/standalone/.next/
)
rm -rf build/workbench-server
mv "$stage/.next/standalone" build/workbench-server

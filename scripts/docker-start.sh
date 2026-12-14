#!/usr/bin/env bash
# Container entry: hosted mode behind one port when a public URL is known
# (SESAME_PUBLIC_URL, or RAILWAY_PUBLIC_DOMAIN on Railway), else the local demo.
if [ -n "${SESAME_PUBLIC_URL:-}${RAILWAY_PUBLIC_DOMAIN:-}" ]; then exec bash scripts/serve.sh; fi
exec bash scripts/demo.sh

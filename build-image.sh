#!/bin/sh
set -eu
cd "$(dirname "$0")"

revision=$(git rev-parse :upstream)
if [ "$(git -C upstream rev-parse HEAD)" != "$revision" ] ||
  [ -n "$(git -C upstream status --porcelain --untracked-files=all -- packages/devin packages/cursor packages/qoder)" ]; then
  echo "upstream must match the recorded submodule commit and have clean plugin sources" >&2
  exit 1
fi

docker build --label "io.magpie.plugins.revision=$revision" --tag magpie-gateway:local "$@" .

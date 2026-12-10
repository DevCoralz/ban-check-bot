#!/usr/bin/env bash
# Install the downloader engine (yt-dlp) into a local Python environment.
# The bot looks for .venv/bin/yt-dlp, so this only needs to run once per box.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is missing; install it first." >&2
  exit 1
fi

[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install --quiet --upgrade pip

if [ ! -x .venv/bin/yt-dlp ]; then
  .venv/bin/pip install --quiet yt-dlp
fi
echo "yt-dlp: $(.venv/bin/yt-dlp --version)"

# imageio-ffmpeg brings a static ffmpeg, so big videos can be cut into parts
# without root rights. The bot looks for .venv/bin/ffmpeg.
if [ ! -x .venv/bin/ffmpeg ]; then
  .venv/bin/pip install --quiet imageio-ffmpeg
  ffmpeg_bin="$(.venv/bin/python -c 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())')"
  ln -sf "$ffmpeg_bin" .venv/bin/ffmpeg
fi
echo "ffmpeg: $(.venv/bin/ffmpeg -version | head -1)"

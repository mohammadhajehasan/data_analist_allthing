#!/usr/bin/env bash
# Regenerate the login-page promo clip.
#
# The clip is a cinematic promo, not a slideshow of the app: four generated
# keyframes (marketing/promo/frames/p1..p4.jpg), slow push-in on each, mixed
# with crossfades, a moving light band, film grain and a vignette.
#
# Output (each under 1MB):
#   public/media/login-promo.mp4         H.264, 1280x720, 12.6s, silent
#   public/media/login-promo.webm        VP9 copy for smaller downloads
#   public/media/login-promo-poster.jpg  graded still, shown before the video loads
#
# Usage: bash scripts/prepare-login-media.sh
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p public/media

FRAMES=marketing/promo/frames
for i in 1 2 3 4; do
  [ -f "$FRAMES/p$i.jpg" ] || { echo "missing keyframe: $FRAMES/p$i.jpg" >&2; exit 1; }
done

# 3.6s per keyframe, 0.6s crossfades, gentle push-in (zoom 1.00 -> 1.18).
SCALE="scale=1600:900:force_original_aspect_ratio=increase,crop=1600:900,setsar=1,fps=25"
ZOOM="zoompan=z='min(zoom+0.0009,1.18)':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1280x720:fps=25"

ffmpeg -y -loglevel error \
  -loop 1 -t 3.6 -i "$FRAMES/p1.jpg" \
  -loop 1 -t 3.6 -i "$FRAMES/p2.jpg" \
  -loop 1 -t 3.6 -i "$FRAMES/p3.jpg" \
  -loop 1 -t 3.6 -i "$FRAMES/p4.jpg" \
  -filter_complex "\
[0:v]$SCALE,$ZOOM[v0];\
[1:v]$SCALE,$ZOOM[v1];\
[2:v]$SCALE,$ZOOM[v2];\
[3:v]$SCALE,$ZOOM[v3];\
[v0][v1]xfade=transition=fadeblack:duration=0.6:offset=3.0[x1];\
[x1][v2]xfade=transition=circleopen:duration=0.6:offset=6.0[x2];\
[x2][v3]xfade=transition=fade:duration=0.6:offset=9.0[x3];\
[x3]eq=contrast=1.07:saturation=1.18,unsharp=5:5:0.5,vignette=PI/4.2,\
noise=alls=6:allf=t,drawbox=x='-300+(t*260)':y=0:w=90:h=720:color=white@0.05:t=fill,\
fade=t=in:st=0:d=0.7,fade=t=out:st=11.9:d=0.7,format=yuv420p[out]" \
  -map "[out]" -t 12.6 -an -c:v libx264 -preset slow -crf 27 -pix_fmt yuv420p \
  -movflags +faststart public/media/login-promo.mp4

ffmpeg -y -loglevel error -i public/media/login-promo.mp4 -an \
  -c:v libvpx-vp9 -crf 36 -b:v 0 -row-mt 1 -deadline good -cpu-used 4 \
  public/media/login-promo.webm

# Poster keeps the graded look, so the still and the video match.
ffmpeg -y -loglevel error -ss 1.5 -i public/media/login-promo.mp4 -frames:v 1 \
  -q:v 4 public/media/login-promo-poster.jpg

ls -lh public/media/login-promo.mp4 public/media/login-promo.webm public/media/login-promo-poster.jpg

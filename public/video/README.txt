Drop the hero background loop here.

  persis-loop.mp4          the looping clip (1080p, no audio track)
  persis-loop-poster.jpg   first frame, used before the clip loads, on mobile,
                           and when prefers-reduced-motion is set

Guidelines for the clip itself:

  * 6-15 seconds, seamless loop. A hard cut at the loop point is more obvious
    than a slow one, so overlap the first and last second.
  * Muted. The <video> is muted and there is no audio element on the page; a
    track would just be dead weight.
  * Dark or low-contrast. White headline text sits on top behind a two-stop
    scrim, so a bright clip forces the scrim darker and hides the footage.
  * No embedded captions or logos. This is ambience, not content.
  * Target 2-4 MB for the whole loop. Re-encode with:
      ffmpeg -i source.mp4 -an -t 12 -vf scale=1920:-2 \
        -c:v libx264 -crf 28 -preset slow -movflags +faststart \
        -pix_fmt yuv420p persis-loop.mp4
    and take the poster from the first frame:
      ffmpeg -i persis-loop.mp4 -frames:v 1 -q:v 4 persis-loop-poster.jpg

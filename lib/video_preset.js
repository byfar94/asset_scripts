// The one definition of "web-ready video". video_encoder.js builds its ffmpeg
// arguments from this, and a future server-side worker (encoding a therapist's
// upload on the fly) should import it rather than restate the numbers, so the
// library videos and user videos always come out the same.
//
// Why these values: H.264 + yuv420p plays everywhere, including older iOS.
// CRF 22 at preset slow is visually transparent for hand-therapy footage
// (static camera, one subject) while cutting phone exports by roughly 80%.
// 720 on the SHORT side keeps portrait phone clips at 720x1280 and landscape
// at 1280x720; nothing is ever upscaled. AAC 96k is plenty for narration.
// Metadata is stripped (camera tags, creation date) and +faststart moves the
// index to the front so playback starts before the download finishes.
export const WEB_VIDEO_PRESET = Object.freeze({
  container: "mp4",
  videoCodec: "libx264",
  preset: "slow",
  crf: 22,
  maxShortSide: 720,
  pixelFormat: "yuv420p",
  audioCodec: "aac",
  audioBitrate: "96k",
  // An audio track whose loudest sample is at or below this is treated as
  // silent and dropped rather than encoded.
  silentMaxDb: -70,
  stripMetadata: true,
  faststart: true,
});

// Short side capped at maxShortSide, never upscaled; -2 keeps the other side
// even (required by yuv420p). iw/ih are post-autorotate, so portrait phone
// footage caps its width, landscape caps its height.
export function scaleFilter(maxShortSide = WEB_VIDEO_PRESET.maxShortSide) {
  return (
    `scale=w=if(gt(iw\\,ih)\\,-2\\,min(${maxShortSide}\\,iw))` +
    `:h=if(gt(iw\\,ih)\\,min(${maxShortSide}\\,ih)\\,-2)`
  );
}

/**
 * ffmpeg arguments for one encode. `crf` may override the preset's (the CLI's
 * --crf); everything else is fixed so every encoder agrees.
 */
export function ffmpegArgs({ input, output, keepAudio, crf = WEB_VIDEO_PRESET.crf }) {
  const p = WEB_VIDEO_PRESET;
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    "-i", input,
    "-map", "0:v:0",
    ...(keepAudio ? ["-map", "0:a:0"] : []),
    "-vf", scaleFilter(p.maxShortSide),
    "-c:v", p.videoCodec, "-preset", p.preset, "-crf", String(crf),
    "-pix_fmt", p.pixelFormat,
    ...(keepAudio ? ["-c:a", p.audioCodec, "-b:a", p.audioBitrate] : ["-an"]),
    ...(p.stripMetadata ? ["-map_metadata", "-1"] : []),
    ...(p.faststart ? ["-movflags", "+faststart"] : []),
    output,
  ];
}

/** One line for reports and logs. */
export function describePreset(crf = WEB_VIDEO_PRESET.crf) {
  const p = WEB_VIDEO_PRESET;
  return `${p.videoCodec} preset ${p.preset}, CRF ${crf}, short side <= ${p.maxShortSide}px, ${p.pixelFormat}, ${p.audioCodec.toUpperCase()} ${p.audioBitrate}, +faststart`;
}

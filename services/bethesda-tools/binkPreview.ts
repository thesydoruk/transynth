/**
 * A Bink 2 video as an MP4 a browser plays: the editor's preview of a cutscene.
 *
 * FFmpeg reads Bink 2 audio but has no decoder for its picture (`KB2g`), so RAD's
 * own `radvideo64.exe BinkConv` decodes it under Wine, as it does for BinkMix.
 * Writing an AVI needs a Video for Windows codec Wine does not have, so the frames
 * come out as a BMP sequence, already scaled to at most 720 lines (`/Scale`), and
 * FFmpeg encodes them with the sound the caller sends (the dub, or the original
 * narration): H.264 at constant quality 23, the fastest preset, on NVENC when the
 * container has a GPU and on libx264 when it has not. The stream is the one every
 * browser plays — High profile, 4:2:0, AAC, the index at the front of the file.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { toWinePath } from './wineSlots';

const execFileAsync = promisify(execFile);

/** The preview's height: enough to judge lip sync and subtitles, a quarter of 1080p's pixels. */
export const PREVIEW_MAX_HEIGHT = 720;

export type VideoGeometry = { width: number; height: number; frameRate: string };

/** `ffprobe -show_entries stream=width,height,r_frame_rate -of json`: the first video stream. */
export const parseGeometry = (json: string): VideoGeometry => {
  const stream = (JSON.parse(json) as { streams?: Record<string, unknown>[] }).streams?.[0];
  const width = Number(stream?.width);
  const height = Number(stream?.height);
  const frameRate = String(stream?.r_frame_rate ?? '');
  if (!(width > 0 && height > 0) || !/^\d+(\/\d+)?$/.test(frameRate) || frameRate.startsWith('0')) {
    throw new Error(`ffprobe gave no usable video stream: ${json.slice(0, 200)}`);
  }
  return { width, height, frameRate };
};

/** The frame size of the preview: the video's own up to 720 lines, the width kept even. */
export const previewSize = (
  width: number,
  height: number,
  maxHeight = PREVIEW_MAX_HEIGHT,
): { width: number; height: number } => {
  if (height <= maxHeight) return { width: width - (width % 2), height: height - (height % 2) };
  const scaled = Math.round((width * maxHeight) / height);
  return { width: scaled - (scaled % 2), height: maxHeight };
};

/**
 * `/NoAudio`: the frames need no sound, and BinkConv otherwise reads track 0, which
 * the S.P.E.C.I.A.L. films lack (their tracks are 1–5) — it then waits on a "No sound
 * found" dialog nobody can click. An unknown switch opens the help window the same way.
 */
export const binkConvArgs = (
  exe: string,
  inputBk2: string,
  framesDir: string,
  size: { width: number; height: number },
): string[] => [
  exe,
  'BinkConv',
  toWinePath(inputBk2),
  toWinePath(path.join(framesDir, 'f.bmp')),
  `/Scale${size.width},${size.height}`,
  '/NoAudio',
  '/O',
  '/AutoClose',
];

/**
 * The FFmpeg input pattern of what BinkConv wrote: `f000.bmp`, `f001.bmp`, … with as
 * many digits as the frame count needs, so the width is read off the first file.
 */
export const framePattern = (
  names: readonly string[],
): { pattern: string; start: number; count: number } => {
  const frames = names
    .map((name) => /^f(\d+)\.bmp$/i.exec(name))
    .filter((m): m is RegExpExecArray => m !== null)
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  if (frames.length === 0) throw new Error('BinkConv wrote no frames');
  const first = frames[0]![1]!;
  return { pattern: `f%0${first.length}d.bmp`, start: Number(first), count: frames.length };
};

export type PreviewEncoder = 'nvenc' | 'x264';

/** H.264 at constant quality 23 with the encoder's fastest preset. */
const VIDEO_CODEC: Record<PreviewEncoder, string[]> = {
  nvenc: ['-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '23', '-b:v', '0'],
  x264: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23'],
};

export const encodeArgs = (opts: {
  encoder: PreviewEncoder;
  framesDir: string;
  frames: { pattern: string; start: number };
  frameRate: string;
  soundWav: string;
  outMp4: string;
}): string[] => [
  '-hide_banner',
  '-v',
  'error',
  '-y',
  '-framerate',
  opts.frameRate,
  '-start_number',
  String(opts.frames.start),
  '-i',
  path.join(opts.framesDir, opts.frames.pattern),
  '-i',
  opts.soundWav,
  '-map',
  '0:v:0',
  '-map',
  '1:a:0',
  ...VIDEO_CODEC[opts.encoder],
  '-pix_fmt',
  'yuv420p',
  '-profile:v',
  'high',
  '-c:a',
  'aac',
  '-b:a',
  '160k',
  '-shortest',
  '-movflags',
  '+faststart',
  opts.outMp4,
];

export type BinkPreviewTool = {
  wine: string;
  exe: string;
  env: NodeJS.ProcessEnv;
  ffmpeg: string;
  ffprobe: string;
  timeoutMs: number;
};

export type BinkPreviewOutcome = { encoder: PreviewEncoder; frames: number };

/** BinkConv to frames, then FFmpeg to MP4; `workDir` holds the frames and is the caller's to remove. */
export const makeBinkPreview = async (
  tool: BinkPreviewTool,
  opts: { inputBk2: string; soundWav: string; outMp4: string; workDir: string },
): Promise<BinkPreviewOutcome> => {
  const { stdout } = await execFileAsync(
    tool.ffprobe,
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,r_frame_rate',
      '-of',
      'json',
      opts.inputBk2,
    ],
    { timeout: 60_000 },
  );
  const geometry = parseGeometry(stdout);
  const framesDir = path.join(opts.workDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  await execFileAsync(
    'xvfb-run',
    [
      '-a',
      tool.wine,
      ...binkConvArgs(
        tool.exe,
        opts.inputBk2,
        framesDir,
        previewSize(geometry.width, geometry.height),
      ),
    ],
    { env: tool.env, timeout: tool.timeoutMs, maxBuffer: 1024 * 1024 },
  );
  const frames = framePattern(fs.readdirSync(framesDir));

  const encode = (encoder: PreviewEncoder) =>
    execFileAsync(
      tool.ffmpeg,
      encodeArgs({
        encoder,
        framesDir,
        frames,
        frameRate: geometry.frameRate,
        soundWav: opts.soundWav,
        outMp4: opts.outMp4,
      }),
      { timeout: tool.timeoutMs, maxBuffer: 4 * 1024 * 1024 },
    );
  let encoder: PreviewEncoder = 'nvenc';
  try {
    await encode('nvenc');
  } catch (err) {
    // No GPU in this container, or no NVENC session free: the CPU encoder does the same.
    console.warn(
      `NVENC unavailable (${err instanceof Error ? err.message : String(err)}); libx264`,
    );
    encoder = 'x264';
    await encode('x264');
  }
  if (!fs.existsSync(opts.outMp4) || fs.statSync(opts.outMp4).size === 0) {
    throw new Error('FFmpeg left no preview');
  }
  return { encoder, frames: frames.count };
};

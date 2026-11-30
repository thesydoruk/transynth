import { describe, expect, it } from '@jest/globals';
import { binkConvArgs, encodeArgs, framePattern, parseGeometry, previewSize } from '../binkPreview';

describe('binkPreview', () => {
  it('reads the size and rate of the Bink 2 picture ffprobe cannot decode', () => {
    const json = JSON.stringify({
      streams: [{ width: 1920, height: 1080, r_frame_rate: '24000/1001' }],
    });
    expect(parseGeometry(json)).toEqual({ width: 1920, height: 1080, frameRate: '24000/1001' });
    expect(() => parseGeometry('{"streams":[]}')).toThrow(/no usable video stream/);
    expect(() =>
      parseGeometry(JSON.stringify({ streams: [{ width: 10, height: 10, r_frame_rate: '0/0' }] })),
    ).toThrow();
  });

  it('scales to 720 lines with an even width, and never up', () => {
    expect(previewSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(previewSize(1920, 800)).toEqual({ width: 1728, height: 720 });
    expect(previewSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(previewSize(641, 361)).toEqual({ width: 640, height: 360 });
  });

  it('asks BinkConv for a frame sequence at the preview size', () => {
    const args = binkConvArgs('/opt/bethesda/radvideo64.exe', '/tmp/w/in.bk2', '/tmp/w/frames', {
      width: 1280,
      height: 720,
    });
    expect(args.slice(0, 2)).toEqual(['/opt/bethesda/radvideo64.exe', 'BinkConv']);
    expect(args[2]).toMatch(/^Z:.*\\in\.bk2$/);
    expect(args[3]).toMatch(/^Z:.*\\frames\\f\.bmp$/);
    // No sound: BinkConv would read track 0, which some videos lack, and hang on a dialog.
    expect(args.slice(4)).toEqual(['/Scale1280,720', '/NoAudio', '/O', '/AutoClose']);
  });

  it('reads the numbering off the frames BinkConv wrote', () => {
    expect(framePattern(['f002.bmp', 'f000.bmp', 'f001.bmp', 'conv.log'])).toEqual({
      pattern: 'f%03d.bmp',
      start: 0,
      count: 3,
    });
    expect(framePattern(['f0000.bmp', 'f3999.bmp'])).toMatchObject({ pattern: 'f%04d.bmp' });
    expect(() => framePattern([])).toThrow(/no frames/);
  });

  it('encodes H.264 at quality 23 a browser plays, on NVENC or libx264', () => {
    const base = {
      framesDir: '/tmp/w/frames',
      frames: { pattern: 'f%03d.bmp', start: 0 },
      frameRate: '24000/1001',
      soundWav: '/tmp/w/sound.wav',
      outMp4: '/tmp/w/preview.mp4',
    };
    const nvenc = encodeArgs({ ...base, encoder: 'nvenc' });
    expect(nvenc).toEqual(
      expect.arrayContaining(['h264_nvenc', 'p1', '-cq', '23', 'yuv420p', 'high', 'aac']),
    );
    expect(nvenc.slice(-3)).toEqual(['-movflags', '+faststart', '/tmp/w/preview.mp4']);
    const x264 = encodeArgs({ ...base, encoder: 'x264' });
    expect(x264).toEqual(expect.arrayContaining(['libx264', 'ultrafast', '-crf', '23']));
    expect(x264).not.toContain('h264_nvenc');
  });
});

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from '@jest/globals';
import { requestTakeAnalysis } from '../serviceClients';

let server: http.Server | null = null;

/** A stand-in for voice-fx that answers every request the same way. */
const serve = async (status: number, body: unknown): Promise<{ host: string; seen: string[] }> => {
  const seen: string[] = [];
  server = http.createServer((request, response) => {
    seen.push(`${request.method} ${request.url} ${request.headers['content-type']?.split(';')[0]}`);
    request.resume();
    request.on('end', () => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return { host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
};

afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  server = null;
});

describe('requestTakeAnalysis', () => {
  it('posts the take and reads the measures under the name of their analyzer', async () => {
    const { host, seen } = await serve(200, {
      analyzer: 'praat-ac-1',
      sample_rate: 22050,
      duration_sec: 2.415,
      features: { f0_median_hz: 187.4, brightness_db: -6.5, voiced_ratio: 0.71, alpha_db: null },
    });

    expect(await requestTakeAnalysis(host, Buffer.from('RIFF'))).toEqual({
      analyzer: 'praat-ac-1',
      durationSec: 2.415,
      measures: { f0_median_hz: 187.4, brightness_db: -6.5, voiced_ratio: 0.71, alpha_db: null },
    });
    expect(seen).toEqual(['POST /v1/measure-take multipart/form-data']);
  });

  it('answers a take with nothing to measure with no measures', async () => {
    const { host } = await serve(200, {
      analyzer: 'praat-ac-1',
      duration_sec: 0.2,
      features: null,
    });
    expect((await requestTakeAnalysis(host, Buffer.from('RIFF'))).measures).toBeNull();
  });

  it('fails on a refusal and on a service too old to measure', async () => {
    const refused = await serve(400, { detail: 'cannot decode audio' });
    await expect(requestTakeAnalysis(refused.host, Buffer.from('x'))).rejects.toThrow(
      /take analysis failed \(400 .*cannot decode audio/,
    );
    await new Promise((resolve) => server!.close(resolve));

    const old = await serve(200, { features: {} });
    await expect(requestTakeAnalysis(old.host, Buffer.from('x'))).rejects.toThrow(/no analyzer/);
  });
});

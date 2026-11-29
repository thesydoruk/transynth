import { describe, expect, it } from '@jest/globals';
import type { ContainerState, HostDriver } from '../driver';
import { parseFleetInventory } from '../inventory';
import { ReleaseKeeper } from '../release';

const inventory = parseFleetInventory(`
hosts:
  - name: box
    ssh: me@box
    gpus: [{ index: 0, name: card, vramMb: 20000 }]
services:
  - name: fish
    kinds: [tts]
    host: box
    gpu: 0
    url: http://fish:8080
    vramMb: 9000
    startTimeoutSec: 20
    compose: { dir: /srv/fish, services: [vllm, server] }
    release: v0.7.0
  - name: plain
    kinds: [llm]
    host: box
    gpu: 0
    url: http://plain:8000
    vramMb: 1000
    compose: { dir: /srv/plain, services: [plain] }
`);
const [host] = inventory.hosts;
const [fish, plain] = inventory.services;

class FakeDriver implements HostDriver {
  deployed: string | null = 'v0.6.0';
  calls: string[] = [];
  failWith: string | null = null;
  readFails = false;
  async containerState(): Promise<ContainerState> {
    return 'stopped';
  }
  async up(): Promise<void> {}
  async stop(): Promise<void> {}
  async gpuUsedMb(): Promise<number | null> {
    return null;
  }
  async deployedRelease(): Promise<string | null> {
    if (this.readFails) throw new Error('ssh: connect timed out');
    return this.deployed;
  }
  async deployRelease(_host: unknown, service: { name: string }, running: boolean): Promise<void> {
    this.calls.push(`deploy ${service.name} ${running ? 'running' : 'stopped'}`);
    if (this.failWith) throw new Error(this.failWith);
    this.deployed = 'v0.7.0';
  }
}

const build = () => {
  const driver = new FakeDriver();
  const keeper = new ReleaseKeeper(driver, { info: () => undefined, warn: () => undefined });
  return { driver, keeper };
};

describe('ReleaseKeeper', () => {
  it('rebuilds a stopped service whose checkout is at another release', async () => {
    const { driver, keeper } = build();
    const outcome = await keeper.keep(host!, fish!, { container: 'stopped', busy: true }, 0);
    expect(outcome).toBe('deployed');
    expect(driver.calls).toEqual(['deploy fish stopped']);
    expect(keeper.view(fish!)).toEqual({ wanted: 'v0.7.0', deployed: 'v0.7.0', error: null });
    // The host now says v0.7.0: nothing more to do.
    expect(await keeper.keep(host!, fish!, { container: 'stopped', busy: false }, 1_000)).toBe(
      'none',
    );
    expect(driver.calls).toHaveLength(1);
  });

  it('leaves a running service alone while it has work, and replaces it once idle', async () => {
    const { driver, keeper } = build();
    expect(await keeper.keep(host!, fish!, { container: 'running', busy: true }, 0)).toBe('none');
    expect(driver.calls).toEqual([]);
    expect(keeper.view(fish!)).toMatchObject({ wanted: 'v0.7.0', deployed: 'v0.6.0' });
    expect(await keeper.keep(host!, fish!, { container: 'running', busy: false }, 5_000)).toBe(
      'restarted',
    );
    expect(driver.calls).toEqual(['deploy fish running']);
  });

  it('retries a failed deployment only after the service start timeout', async () => {
    const { driver, keeper } = build();
    driver.failWith = 'build failed';
    const idle = { container: 'stopped' as const, busy: false };
    expect(await keeper.keep(host!, fish!, idle, 0)).toBe('none');
    expect(keeper.view(fish!)).toMatchObject({ deployed: 'v0.6.0', error: 'build failed' });
    expect(await keeper.keep(host!, fish!, idle, 10_000)).toBe('none');
    expect(driver.calls).toHaveLength(1);
    driver.failWith = null;
    expect(await keeper.keep(host!, fish!, idle, 21_000)).toBe('deployed');
    expect(driver.calls).toHaveLength(2);
    expect(keeper.view(fish!)).toMatchObject({ deployed: 'v0.7.0', error: null });
  });

  it('does nothing for a service without a release or a host it cannot see', async () => {
    const { driver, keeper } = build();
    expect(await keeper.keep(host!, plain!, { container: 'stopped', busy: false }, 0)).toBe('none');
    expect(keeper.view(plain!)).toBeNull();
    expect(await keeper.keep(host!, fish!, { container: 'unknown', busy: false }, 0)).toBe('none');
    driver.readFails = true;
    expect(await keeper.keep(host!, fish!, { container: 'stopped', busy: false }, 0)).toBe('none');
    expect(driver.calls).toEqual([]);
    expect(keeper.view(fish!)).toMatchObject({ error: 'ssh: connect timed out' });
  });
});

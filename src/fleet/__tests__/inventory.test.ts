import { describe, expect, it } from '@jest/globals';
import { parseFleetInventory } from '../inventory';

const base = `
hosts:
  - name: a
    context: ctx-a
    ssh: me@a
    gpus: [{ index: 0, name: card, vramMb: 1000 }]
    allow: [llm, tts]
services:
  - name: s1
    kinds: [llm]
    host: a
    compose: { dir: /opt/s1, files: [], project: null, services: [s1] }
    url: http://a:8000/
    vramMb: 500
`;

describe('parseFleetInventory', () => {
  it('fills defaults and normalizes the url', () => {
    const inv = parseFleetInventory(base);
    expect(inv.pollSec).toBe(15);
    expect(inv.hosts[0]).toMatchObject({
      name: 'a',
      context: 'ctx-a',
      ssh: 'me@a',
      allow: ['llm', 'tts'],
    });
    expect(inv.services[0]).toMatchObject({
      name: 's1',
      kinds: ['llm'],
      gpu: 0,
      url: 'http://a:8000',
      maxParallel: 1,
      priority: 0,
      idleUnloadSec: 300,
      startTimeoutSec: 600,
      compose: { dir: '/opt/s1', files: [], project: null, services: ['s1'] },
    });
  });

  it('rejects unknown hosts, disallowed kinds, missing gpus and duplicates', () => {
    expect(() => parseFleetInventory(base.replace('host: a', 'host: b'))).toThrow('unknown host b');
    expect(() => parseFleetInventory(base.replace('kinds: [llm]', 'kinds: [asr]'))).toThrow(
      'not allowed on host a',
    );
    expect(() =>
      parseFleetInventory(base.replace('vramMb: 500', 'vramMb: 500\n    gpu: 3')),
    ).toThrow('wants gpu 3');
    expect(() => parseFleetInventory(base.replace('kinds: [llm]', 'kinds: [nope]'))).toThrow(
      'unknown service kind',
    );
    expect(() =>
      parseFleetInventory(
        `${base}  - name: s1\n    kinds: [tts]\n    host: a\n    compose: { dir: /x, files: [], project: null, services: [y] }\n    url: http://x\n    vramMb: 1\n`,
      ),
    ).toThrow('duplicate service s1');
    expect(() => parseFleetInventory('hosts: []')).toThrow('no hosts');
  });
});

const cpuBase = base.replace('allow: [llm, tts]', 'allow: [llm, tts, tools]');

describe('parseFleetInventory CPU services', () => {
  it('accepts a service without gpu as CPU-only with no VRAM, and keep', () => {
    const inv = parseFleetInventory(
      `${cpuBase}  - name: tools\n    kinds: [tools]\n    host: a\n    keep: true\n    compose: { dir: /x, service: t }\n    url: http://t\n`,
    );
    expect(inv.services[1]).toMatchObject({ name: 'tools', gpu: null, vramMb: 0, keep: true });
    expect(inv.services[0]).toMatchObject({ keep: false });
  });

  it('puts a service with vramMb but no gpu on gpu 0', () => {
    const inv = parseFleetInventory(
      `${cpuBase}  - name: t
    kinds: [tools]
    host: a
    compose: { dir: /x, service: t }
    url: http://t
    vramMb: 5
`,
    );
    expect(inv.services[1]).toMatchObject({ gpu: 0, vramMb: 5, keep: false });
  });
});

describe('parseFleetInventory release', () => {
  const withRelease = (release: string): string =>
    `${base}  - name: s2
    kinds: [tts]
    host: a
    compose: { dir: /opt/s2, services: [engine, gateway] }
    url: http://a:8080
    vramMb: 100
    release: ${release}
`;

  it('reads a bare tag and rebuilds every compose service by default', () => {
    const inv = parseFleetInventory(withRelease('v1.2.0'));
    expect(inv.services[0]).toMatchObject({ release: null });
    expect(inv.services[1]).toMatchObject({
      release: { tag: 'v1.2.0', build: ['engine', 'gateway'] },
    });
  });

  it('reads the services to rebuild', () => {
    const inv = parseFleetInventory(withRelease('{ tag: v1.2.0, build: [gateway] }'));
    expect(inv.services[1]?.release).toEqual({ tag: 'v1.2.0', build: ['gateway'] });
  });

  it('rejects a tag that is not a tag name and a build outside the service', () => {
    expect(() => parseFleetInventory(withRelease('"v1; rm -rf /"'))).toThrow('not a tag name');
    expect(() => parseFleetInventory(withRelease('{ tag: v1.2.0, build: [other] }'))).toThrow(
      'not one of its own',
    );
  });
});

/**
 * Keeping a service at the release its inventory entry names.
 *
 * A service with `release` is deployed by the controller, not by hand: when the checkout
 * on the host was last built from another tag, the controller fetches the tag, checks it
 * out, rebuilds the images and replaces the containers (`releaseCommands` in the driver).
 * Changing the tag in `fleet.yml` is the whole deployment.
 *
 * It never happens under a job. A running service whose kinds are in demand keeps the
 * release it has until the demand is gone; a stopped one is rebuilt before its next
 * start. A failed attempt leaves the old containers runnable and is retried after the
 * service's own `startTimeoutSec`.
 *
 * The build runs inside the tick, so the controller does nothing else while it lasts.
 */
import type { ContainerState, HostDriver } from './driver';
import type { FleetHost, FleetService } from './inventory';

export type ReleaseView = {
  wanted: string;
  /** What the checkout was last built from; null before the first deployment. */
  deployed: string | null;
  error: string | null;
};

export type ReleaseOutcome = 'none' | 'deployed' | 'restarted';

type Kept = { deployed: string | null; failedAtMs: number | null; error: string | null };

type Log = {
  info: (msg: string, meta?: unknown) => void;
  warn: (msg: string, meta?: unknown) => void;
};

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class ReleaseKeeper {
  private readonly kept = new Map<string, Kept>();

  constructor(
    private readonly driver: HostDriver,
    private readonly log: Log,
  ) {}

  /**
   * Deploy the service's release if the host has another one. `restarted` means the
   * running containers were replaced and are coming up again; `deployed` that a stopped
   * service is ready for its next start.
   */
  async keep(
    host: FleetHost,
    service: FleetService,
    state: { container: ContainerState | 'unknown'; busy: boolean },
    nowMs: number,
  ): Promise<ReleaseOutcome> {
    const release = service.release;
    if (!release || state.container === 'unknown') return 'none';
    const kept = this.kept.get(service.name) ?? { deployed: null, failedAtMs: null, error: null };
    this.kept.set(service.name, kept);
    try {
      kept.deployed = await this.driver.deployedRelease(host, service);
    } catch (err) {
      kept.error = message(err);
      return 'none';
    }
    if (kept.deployed === release.tag) {
      kept.error = null;
      kept.failedAtMs = null;
      return 'none';
    }
    const running = state.container === 'running';
    if (running && state.busy) return 'none';
    const cooldownMs = service.startTimeoutSec * 1000;
    if (kept.failedAtMs != null && nowMs - kept.failedAtMs < cooldownMs) return 'none';

    this.log.info('fleet: deploying release', {
      service: service.name,
      from: kept.deployed,
      to: release.tag,
    });
    try {
      await this.driver.deployRelease(host, service, running);
    } catch (err) {
      kept.failedAtMs = nowMs;
      kept.error = message(err);
      this.log.warn('fleet: release failed', { service: service.name, error: kept.error });
      return 'none';
    }
    kept.deployed = release.tag;
    kept.failedAtMs = null;
    kept.error = null;
    this.log.info('fleet: release deployed', { service: service.name, release: release.tag });
    return running ? 'restarted' : 'deployed';
  }

  view(service: FleetService): ReleaseView | null {
    if (!service.release) return null;
    const kept = this.kept.get(service.name);
    return {
      wanted: service.release.tag,
      deployed: kept?.deployed ?? null,
      error: kept?.error ?? null,
    };
  }
}

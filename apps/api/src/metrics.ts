/**
 * Opt-in process counters for load runs, printed once at shutdown (D18). No
 * metrics route. Event-loop delay is sampled every `RESOLUTION_MS`, and the
 * figures reported are the excess over that interval.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';

const RESOLUTION_MS = 10;

export function collectMetrics() {
  const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  delay.enable();
  const cpuAtStart = process.cpuUsage();
  const statuses: Record<string, number> = {};
  const excessMs = (nanoseconds: number) =>
    Math.max(0, Math.round((nanoseconds / 1e6 - RESOLUTION_MS) * 100) / 100);

  return {
    count(status: number): void {
      statuses[String(status)] = (statuses[String(status)] ?? 0) + 1;
    },
    report() {
      delay.disable();
      const cpu = process.cpuUsage(cpuAtStart);
      return {
        eventLoopDelayMs: {
          p50: excessMs(delay.percentile(50)),
          p99: excessMs(delay.percentile(99)),
          max: excessMs(delay.max),
        },
        cpuMs: { user: Math.round(cpu.user / 1000), system: Math.round(cpu.system / 1000) },
        rssBytes: process.memoryUsage().rss,
        statuses,
      };
    },
  };
}

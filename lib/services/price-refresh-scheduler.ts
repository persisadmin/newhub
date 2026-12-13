/**
 * Weekly scheduler for the published rate schedules.
 *
 * Started from the Node-bundled /api/health route, alongside the support
 * sweep. Railway's health check hits that route regularly, which keeps the
 * timer alive and gives the process a chance to boot the scheduler.
 *
 * The refresh runs on a weekly interval. It is deliberately NOT run on boot:
 * the first run costs a vision call per strip of every schedule, and a
 * container that restarts often would burn through the model quota.
 */

import { logger } from "@/lib/logger";
import { refreshPublishedRates } from "@/lib/services/price-refresh";

/** Weekly. */
const REFRESH_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/** Give the process a moment to settle before the first refresh. */
const INITIAL_DELAY_MS = 10 * 60 * 1000;

let timer: ReturnType<typeof setInterval> | null = null;
let bootTimer: ReturnType<typeof setTimeout> | null = null;

/** True when a refresh is currently running (the timer must not overlap). */
let running = false;

async function runOnce() {
  if (running) {
    logger.warn("qso.refresh_skipped", { reason: "already running" });
    return;
  }
  running = true;
  try {
    const result = await refreshPublishedRates();
    logger.info("qso.refresh_scheduled", {
      totalWritten: result.totalWritten,
      durationMs: result.durationMs,
      failures: result.schedules.filter((s) => s.error).map((s) => s.key),
    });
  } catch (err) {
    logger.error("qso.refresh_failed", { error: String(err).slice(0, 300) });
  } finally {
    running = false;
  }
}

/** Idempotent weekly refresh starter. */
export function startPriceRefreshScheduler(): void {
  if (timer) return;
  timer = setInterval(() => {
    void runOnce();
  }, REFRESH_INTERVAL_MS);
  timer.unref?.();
  bootTimer = setTimeout(() => {
    void runOnce();
  }, INITIAL_DELAY_MS);
  bootTimer.unref?.();
  logger.info("qso.scheduler_started", { intervalMs: REFRESH_INTERVAL_MS, initialDelayMs: INITIAL_DELAY_MS });
}

/** Stop the scheduler (used by tests and by a clean shutdown). */
export function stopPriceRefreshScheduler(): void {
  if (timer) clearInterval(timer);
  if (bootTimer) clearTimeout(bootTimer);
  timer = null;
  bootTimer = null;
}

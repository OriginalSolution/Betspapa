/**
 * One log line every few minutes with the process memory, so a Render out-of-memory kill
 * can be read back from the logs: [mem] rss 812 MB, heap 540/690 MB, buffers 31 MB.
 * Render kills the process at 2 GiB of resident memory, which is more than the JS heap.
 */
const MB = 1048576;

export function memoryLine(usage = process.memoryUsage()) {
  const mb = (n) => Math.round(n / MB);
  return `[mem] rss ${mb(usage.rss)} MB, heap ${mb(usage.heapUsed)}/${mb(usage.heapTotal)} MB, external ${mb(usage.external)} MB, buffers ${mb(usage.arrayBuffers || 0)} MB`;
}

export function startMemWatch({ log = console.log, everyMs = 5 * 60 * 1000, usage = () => process.memoryUsage() } = {}) {
  let peak = 0;
  const tick = () => {
    const now = usage();
    peak = Math.max(peak, now.rss);
    log(`${memoryLine(now)}, peak since start ${Math.round(peak / MB)} MB`);
  };
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Small load test for the smartoai.agents preview server.
 *
 * Sends a fixed number of requests with a fixed concurrency and reports
 * latency and status codes. It never floods: keep the numbers small.
 *
 * Usage:
 *   node scripts/load-test.mjs [--url http://127.0.0.1:3000] [--requests 200] [--concurrency 20]
 */

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
};

const base = arg("url", "http://127.0.0.1:3000");
const total = Number.parseInt(arg("requests", "200"), 10);
const concurrency = Number.parseInt(arg("concurrency", "20"), 10);
const single = arg("path", "");
const paths = single ? [single] : ["/login", "/evercode/api/ratings"];

const results = {};
const latencies = [];
let next = 0;

async function worker() {
  while (next < total) {
    const index = next;
    next += 1;
    const path = paths[index % paths.length];
    const started = performance.now();
    let status = "error";
    try {
      const response = await fetch(`${base}${path}`, { redirect: "manual" });
      status = String(response.status);
      await response.arrayBuffer();
    } catch (cause) {
      status = `error:${cause.code ?? cause.name}`;
    }
    latencies.push(performance.now() - started);
    results[status] = (results[status] ?? 0) + 1;
  }
}

const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, () => worker()));
const seconds = (performance.now() - started) / 1000;
latencies.sort((a, b) => a - b);
const pct = (p) =>
  latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))];

console.log(
  JSON.stringify(
    {
      url: base,
      paths,
      requests: total,
      concurrency,
      seconds: Number(seconds.toFixed(2)),
      requestsPerSecond: Number((total / seconds).toFixed(1)),
      statuses: results,
      p50Ms: Number(pct(0.5).toFixed(1)),
      p95Ms: Number(pct(0.95).toFixed(1)),
      p99Ms: Number(pct(0.99).toFixed(1)),
      maxMs: Number(latencies[latencies.length - 1].toFixed(1)),
    },
    null,
    2,
  ),
);

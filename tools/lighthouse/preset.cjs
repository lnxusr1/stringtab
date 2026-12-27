// P0.5 pinned perf-benchmark config (01 success criterion; 06 P0.5/P3.8).
// Metric pinned: First Contentful Paint (FCP).
// Device descriptor: "Moto G Power" per 01 — custom deviceEmulation (not a
// Lighthouse built-in), numbers recorded here with the pinned version.
// Throttling: "Slow 4G" per 01 — Chrome DevTools Slow-4G-equivalent values
// as commonly published (approximation; vendor values shift per release).
module.exports = {
  extends: 'lighthouse:default',
  settings: {
    formFactor: 'mobile',
    screenEmulation: {
      mobile: true,
      width: 412,
      height: 732,
      deviceScaleFactor: 2.625,
      disabled: false,
    },
    throttling: {
      rttMs: 150,
      throughputKbps: 1638.4, // ≈1.6 Mbit/s down
      uploadThroughputKbps: 768, // ≈0.75 Mbit/s up
      cpuSlowdownMultiplier: 1,
      requestLatencyMs: 0,
    },
    throttlingMethod: 'simulate',
    onlyAudits: ['first-contentful-paint'],
  },
};

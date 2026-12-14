# Benchmark run

**Result: exit 0, meets R2 on this machine and workload.**

- Evidence: valid
- Correctness: no wrong answer or edit (checker: pass)
- Performance: targets met

Offered 2050 a second for 60 s; achieved 2049.95.
Measured reads: 123000 of 123000 successful. Edits: 60 of 60.

| Latency (ms) | p50 | p95 | p99 | max |
|---|---|---|---|---|
| From dispatch | 0.60 | 1.05 | 2.27 | 10.88 |
| From due time | 1.49 | 2.42 | 3.56 | 12.21 |

## Where and how

```json
{
  "environment": {
    "commit": "69bbbea0c2263955878e4e8c76dde1424f4dafd0",
    "uncommittedChanges": false,
    "node": "v26.15.0",
    "driver": "better-sqlite3 13.2.0",
    "os": "Darwin 23.4.0 arm64",
    "cpu": "Apple M1 Pro",
    "cpus": 10,
    "memoryBytes": 17179869184,
    "power": "AC Power"
  },
  "run": {
    "profile": "acceptance",
    "edits": true,
    "offeredRate": 2050,
    "warmupSeconds": 10,
    "warmupStart": "268619281607583",
    "windowSeconds": 60,
    "maxInFlight": 128,
    "maxQueued": 256,
    "deadlineMs": 2000,
    "transport": "HTTP/1.1 keep-alive on loopback, without TLS",
    "client": "node:http agent, at most 129 connections",
    "workloadSeed": 20261213,
    "fixtureSeed": 20261213,
    "editsPerSecond": 1,
    "editTiming": "one serial writer, at each half second of the window",
    "query": "one indexed decision read in one snapshot for each evaluation",
    "logging": "server request logging on; successful evaluations are not logged",
    "explicitCheckpoints": 0,
    "automaticCheckpoints": "not observable through the driver",
    "arguments": [],
    "processes": "one server, one harness with its writer"
  }
}
```

Database settings, server counters, generator figures, coverage and resource use are in
`report.json`.

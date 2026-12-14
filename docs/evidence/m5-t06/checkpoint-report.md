# Checkpoint cost

Every trial completed. Times in milliseconds; read latency is from due time.

| Trials of | n | distinct pages | checkpoint p50 | checkpoint max | reads near p99 | reads near max | all reads p99 | failed |
|---|---|---|---|---|---|---|---|---|
| 240 one row edits, checkpoint | 5 | 16 | 1.25 | 1.52 | 2.54 | 2.73 | 3.54 | 0 |
| 240 one row edits, no checkpoint | 5 | 15 | — | — | 3.62 | 4.38 | 3.75 | 0 |
| 1200 one row edits, checkpoint | 5 | 42 | 2.03 | 2.83 | 3.77 | 4.13 | 3.95 | 0 |
| 1200 one row edits, no checkpoint | 5 | 43 | — | — | 2.68 | 4.20 | 3.77 | 0 |
| 240 spread edits, checkpoint | 5 | 230 | 3.73 | 4.11 | 4.88 | 5.57 | 3.78 | 0 |
| 240 spread edits, no checkpoint | 5 | 235 | — | — | 3.86 | 4.38 | 3.88 | 0 |
| 1200 spread edits, checkpoint | 5 | 325 | 5.30 | 5.58 | 7.12 | 7.99 | 3.81 | 0 |
| 1200 spread edits, no checkpoint | 5 | 348 | — | — | 2.83 | 4.67 | 3.49 | 0 |

What this does and does not show:

- The checkpoint is one synchronous call on the server's only thread, so its duration is the time
  nothing else is served. Event-loop delay is not sampled separately.
- It is requested between writes. An automatic checkpoint does the same work inside a commit, so
  that edit would also wait; no such edit is timed here.
- Compare a group with its control only where the difference exceeds the spread of single trials.
- The server runs the API from its TypeScript sources, with automatic checkpointing off.

```json
{
  "environment": {
    "commit": "b42236f22aed1ff8cfbd4591ebc08db8ddee90dc",
    "uncommittedChanges": false,
    "node": "v26.15.0",
    "driver": "better-sqlite3 13.2.0",
    "os": "Darwin 23.4.0 arm64",
    "cpu": "Apple M1 Pro",
    "cpus": 10,
    "memoryBytes": 17179869184,
    "power": "AC Power"
  },
  "options": {
    "profile": "acceptance",
    "rate": 2050,
    "seconds": 4,
    "trials": 5,
    "edits": [
      240,
      1200
    ],
    "nearTriggerMs": {
      "before": 5,
      "after": 50
    }
  },
  "settings": {
    "journal_mode": "wal",
    "synchronous": 2,
    "fullfsync": 0,
    "checkpoint_fullfsync": 0,
    "busy_timeout": 25,
    "wal_autocheckpoint": 0,
    "page_size": 4096
  }
}
```

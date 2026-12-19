# Offline audit snapshot-page benchmark

This is a functional and timing baseline for the verifier's in-process page
consumer and preservation comparator. It is not the #152 end-to-end rehearsal
or evidence accepted by the #318 snapshot-capacity estimator. Do not use it
to clear deployment, retention, or scheduling gates.

Run with the repository's existing dependencies:

```sh
node --import tsx scripts/audit/benchmark-snapshot-pages.ts
```

The script needs no environment variables, credentials, network, local
database, cloud store, or scheduler. The deterministic fixture has 100,000
ordinary synthetic v2 events over four scopes (including the global scope),
four corresponding head rows, a fixed archive boundary covering 98,000
events and 2,000 events newer than that boundary. The page stub checks the
caller's previous cursor and decodes serialized JSON. The real
`readSnapshotPages` consumer and `comparePreservation` comparator handle
the resulting input. Use the emitted numbers only for this code path.

- The source fixture applies a 500-row cap and a conservative 480 KiB
  JSON-page cap. SQL separately has its own exact byte checks; simulated
  page byte counts are not measurements of PostgreSQL `jsonb::text` or
  PostgREST wire sizes.
- Each invocation prepares the fixture once. It then performs one untimed
  warm-up for reporting, followed by three reported samples. The total
  sampled time covers paging and boundary comparison only. The mock reading
  and decode duration is a subset of paging; the difference is the
  approximate consumer cost, not instrumentation of sub-functions.
- The peak RSS includes fixture JSON and process/runtime overhead; holding
  all pages in memory is not representative of the live worker. There is
  no fixed speed threshold or pass criterion in the results.
- No v1 graph/recomputation, SQL snapshots/locks/indexes/TOAST, continuing
  DB writes, API transport, GCS reads/writes, manifests or result receipts
  are exercised. The archive comparison consumes only prebuilt in-memory
  evidence. The trials establish no billed storage, production SLO or audit
  success.

## Recorded example (Mac arm64, Node 24.12.0)

At source base `97ba2aaaffeba80ec666b61a68e89d7e90a6ac1a`, three samples
took 1,135.5 to 1,207.9 ms (median 1,136.5 ms). Approximately 1,022.3 to
1,085.4 ms was the page consumer excluding mock reads, 96.5 to 105.4 ms
was mock reads and JSON decoding, and 14.1 to 17.1 ms was the comparison.
The 100,004 rows including heads used 337 pages, at most 334 rows and
490,963 bytes per page, totalling 165,299,194 bytes of mock JSON. Peak
process RSS was approximately 760 MiB including the in-memory fixture.

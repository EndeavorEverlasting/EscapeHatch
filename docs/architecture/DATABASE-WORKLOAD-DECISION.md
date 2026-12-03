# ADR candidate — EscapeHatch workspace persistence and workload selection

Status: **PROPOSED**; no workspace migration, cloud sync or application submission authorized.
Date: 2026-12-03. Owner: EscapeHatch. Repository evidence: README and `docs/WINDOWS_RUNTIME_LIFECYCLE.md`.

## Actual persistence floor

The managed workspace is presently `workspace.v1.json`, with browser working copies, cross-process locking, revision compare-and-set, prior-copy backups and conflict archives. A **SQLite OS-backed transaction lock** is used for locking; the document states that workspace content itself **remains JSON**. Do not call this a SQLite-backed career database or silently replace its provenance/approval guarantees.

**Decision:** retain JSON while it meets measured workload and recovery requirements. Benchmark embedded SQLite as the first optional structured-query upgrade for a single local installation with increasing opportunities, answer records and application-history joins. Evaluate PostgreSQL versus MySQL/InnoDB only for a separately authorized multi-device/server-sharing design with proven need for centralized transactional coordination. Neither a high read ratio nor AI-related features mandate PostgreSQL. User-approved answers, browser form state and final submission authority cannot be inferred from a database record alone.

## Decision method (all candidate engines)

**Do not select PostgreSQL versus MySQL from the read/write ratio alone.** Both InnoDB and PostgreSQL support MVCC, strong transactions, indexes, replication, simple reads and substantial write loads. Compare query shapes, write patterns (append, update, delete, hot-row contention), concurrent transactions, integrity requirements, operational maturity and measured p95/p99 latency. Record the hardware, engine versions, schema, indexes, dataset, isolation level, concurrency, ingest rates, maintenance, replication lag and failure/recovery behavior for each reproducible benchmark.

Distinguish **database selection** (data model, consistency, SQL features, extension support) from **topology** (cache, read replicas, queues, partitioning, sharding, retention). Prefer one correctly indexed and instrumented data store before distributing it. Do not silently replace an accepted store or confuse an architecture candidate with a tested migration.

| Candidate | Fit to test, not assume |
| --- | --- |
| SQLite | Embedded, single-host transactional state and bounded local queries; assess multi-process write contention and backup/recovery |
| PostgreSQL | Complex joins, constraints, transactional coordination, advanced indexing/JSONB; assess MVCC vacuum/storage and actual workload |
| MySQL/InnoDB | Conventional relational CRUD, indexed lookups, transaction and read-replica workloads; assess undo/purge, query plans and actual workload |
| Time-series/analytics specialized store | Only when measured retention, ingestion or analytical workload warrants operational complexity |

The rough workload budget `D = reads_per_sec * mean_read_cost + writes_per_sec * mean_write_cost + maintenance_cost` is a **heuristic for measuring pressure**, not a portable performance formula or permission to assign a winner without benchmarks. Include tail latency, correctness and resource usage as separate outcomes.

## Evidence and promotion gate

1. Identify the **actual current persistence owner**, transaction/lock mechanism, retention, sensitivity and backup/recovery controls from the tested checkout.
2. Write an ADR comparing: **keep current**, **improve queries/indexes/batching**, **SQLite**, **PostgreSQL**, **MySQL/InnoDB**, and a specialized store only when warranted. Falsify alternatives with representative synthetic workloads before choosing.
3. Benchmark at least a simple indexed lookup, representative join/aggregation if used, append insert, competing-row update, cleanup/retention, restart/recovery and simultaneous readers/writers. Measure p50/p95/p99, throughput, CPU, memory, disk and contention/errors; report unsupported cases as NOT_RUN.
4. Any accepted migration must be reversible: versioned schema, isolated shadow import, full field/row/receipt parity, preserved originals, atomic cutover, rollback, retention/privacy review and rerun of repository-native protected tests.
5. Separate proof states: `PROPOSED`, `BENCHMARKED`, `IMPLEMENTED`, `HOST_TESTED`, `PR_COMMITTED`, `MERGED`, `MIGRATED`, `LIVE_OBSERVED`. Neither a committed ADR nor a green GitHub badge proves host installation, data migration or live operation.

**Release boundary:** This ADR is decision support only. It does not start a database, schedule a collector, relocate private data, change a production schema, or authorize data export.

## EscapeHatch-specific acceptance

- Include synthetic opportunities, answer library records, per-ATS form history, read-after-write, two-process conflicting revisions, browser working-copy divergence and restore after interrupted migration.
- Preserve exact workspace owner, private source identity, backup and conflict behavior, explicit approvals and operator-only final form submissions.
- A centralized server would require separate privacy, authentication, access control, retention, encryption, offline availability and user-approved synchronization designs.
- Never place real applicant identities, resumes, contact details, answers or employer credentials in fixtures, PR descriptions or telemetry.
- Run current repo-owned workspace and application-journey regressions before any migration. A SQL schema cannot itself prove browser autofill, live installer behavior or successful application submission.

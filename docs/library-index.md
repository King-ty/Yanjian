# Library index formats

Markdown records remain authoritative. A reader pins a revision before loading the index. The ordered view of accepted records is the same in both formats. A title alone never proves two sources are identical.

## Version 1

The original `data/desk.json` embeds ordered entries and an optional list of partial IDs. Old indexes up to 16 MiB are readable. A generated preview includes the first 512 UTF-16 units of the body and never ends in half a surrogate pair. Use the full record for evidence. Historical dismissal IDs must be retained or normalized to monthly decisions before conversion.

## Version 2

The new encoder keeps the single-file form at or below 768 KiB. Larger views use a checked manifest at the same path. Each part lives at `data/index/<64 lowercase SHA-256 hex digits>.json` and is at most 768 KiB of UTF-8, including punctuation and the final newline. A descriptor stores its digest, byte count and array length. The manifest covers the ordered part references, count and bucket frequencies with a canonical JSON checksum. These checks detect damage. Access control and branch identity still come from the repository connection.

| Field | Purpose |
| --- | --- |
| `sources` | Ordered ID and URL pairs. The shared deduplication rules derive exact DOI and canonical URL keys and retain the first match in public order. |
| `previews` | Record previews and partial flags. Direct pagination reads only overlapping parts. A lookup uses the source table to locate one preview. |
| `terms` | Inverted postings by adjacent lowercased UTF-16 units, grouped into 4,096-row blocks. Each block has eight stripes of 1,024 buckets. Rare buckets hold sorted row numbers. Dense buckets use bitmaps. |
| `frequencies` | Document counts per bucket. A multi-unit query reads just the stripe containing its rarest pair for each block. Every candidate is checked against actual preview fields, so hash collisions cannot introduce extra matches. |

Rows on disk run in reverse public order. Adding a newest record appends to the last chunks. Other edits can change more chunks. Canonical field order prevents churn after a Markdown round trip. Publication must preserve all referenced parts for the active manifest.

## Query contract

`RecordRetrieval` exposes `sources`, `lookup`, and `search`. The matching scope covers id, kind, title, topic, URL, indexed body and individual question links. A search trims and lowercases a literal substring. Exact filters combine with AND and support kind, topic, starred, question link and inclusive updated-date range. Dates use the calendar date written in `updatedAt`. Results retain desk order, total count, next offset and partial flags.

Single-unit terms and pure filters may visit all preview chunks. Search plans the required chunks from page boundaries and posting positions. It loads at most four at once and processes each group in record order, regardless of response order. Question lookups use the same limit. Popular keywords can also require the whole view. Missing or invalid parts needed for the request, invalid manifests and unsupported versions fail explicitly. Unrelated parts are checked during an offline full verification. Use `node scripts/benchmark-library.mjs` to measure the scope and cost with synthetic Chinese records at three sizes. It checks pages, source keys, Unicode queries and the unindexed tail against a linear scan. Reported part reads exclude the manifest and timings exclude network latency.

The domain interface can be consumed by an agent that plans related queries. It has no network, language model, embedding or vector service dependency.

## Publishing and repair

Upgrade the readers before enabling writers. Older research clients that expect an entries array cannot search v2 manifests. Ordinary dismissal, unchanged sync and opening the app do not migrate a library. The next record change that rewrites the preview selects the format by byte size. App archives follow the same rule.

For a large update the sync engine checks the existing part tree at the pinned revision and sends only missing or changed blobs. A single branch update includes the new header, its parts, state and records. Superseded paths are retired only when listed in the prior checked manifest. A damaged header disables cleanup. Shrinking below the threshold returns to v1. Unrelated files and historical commits stay intact.

On a private working copy, run `node scripts/library.mjs verify <directory>`. If the derived index is damaged, preserve the original, verify the Markdown and state order, then use `node scripts/library.mjs rebuild <directory>` and verify again. This command only updates the checkout. It writes each new part before replacing the manifest and leaves unreferenced parts alone. Old nonempty embedded dismissals keep the legacy format until normalized. Review and commit the complete change together.

Run `node scripts/benchmark-library.mjs --publish` for synthetic full writes, repeated sync and archive round trips against a simulated repository. Times include local Git object construction, with no network latency or remote rate limits.

## Discussion lookup

A human sync indexes immutable report identities separately from the formal library. The first sync with reports can add `data/discussions.json`, even when there are no local edits. Older clients ignore it. Each row identifies an inbox directory and its Git tree, or a report path and its Git blob plus explicit candidate ID / parent ID pairs. Both path layouts are covered. Decisions, aliases, credentials and body text are never copied into the catalog. Apply the current aliases and read the current monthly review decisions at query time.

The version 1 header checksums the UTF-8 JSON payload with SHA-256. Small catalogs inline the rows. Over 768 KiB, the payload references ordered, checksum-named blocks under `data/discussions/`. All changes share the same atomic publication as the rest of sync. Only a checked previous header can name a block for retirement. A verified v2 local sync cache is upgraded by refreshing root and data metadata while retaining its known inbox and Markdown subtrees. An unchanged inbox and a review-only update leave this catalog alone.

The report files remain authoritative. A missing catalog can be regenerated by synchronizing. For a checked offline copy, the owner can run `node scripts/library.mjs rebuild DATA_DIRECTORY`. This rewrites the formal indexes and regenerates the discussion catalog from immutable files. It preserves unknown files, omits remote tree IDs and leaves unreferenced blocks untouched. Never run it automatically from a read-only agent session. On a conflicting or damaged header, stop writes, inspect and back up the affected private revision, preserve the original file outside the managed path and sync again. Original reports and review decisions are the backup and restore inputs. A rollback can leave generated files in place.

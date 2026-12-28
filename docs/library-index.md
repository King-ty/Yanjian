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

Single-unit terms and pure filters may visit all preview chunks. Popular keywords can also require the whole view. Missing or invalid parts needed for the request, invalid manifests and unsupported versions fail explicitly. Unrelated parts are checked during an offline full verification. Use `node scripts/benchmark-library.mjs` to measure the scope and cost with synthetic Chinese records at three sizes. It checks pages, source keys, Unicode queries and the unindexed tail against a linear scan. Reported part reads exclude the manifest and timings exclude network latency.

The domain interface can be consumed by an agent that plans related queries. It has no network, language model, embedding or vector service dependency.

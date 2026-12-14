# Runbook: retention, export cleanup, deliverability and Places refresh

Four jobs on the `maintenance` queue (schedules in `apps/worker/src/schedule.ts`). Each logs a one-line summary with counts and ids only.

| Job | Schedule | What it does |
|---|---|---|
| `retention` | daily 02:30 | Deletes leads that are not `won` and whose last activity (or creation, if none) is older than 12 months. Their activity, messages, drafts and score events go with them. A company with no lead left is deleted too (contacts and audits cascade) and so is `<DATA_DIR>/screenshots/<companyId>/`. A company that still has another lead is kept. |
| `export-cleanup` | daily 03:00 | Deletes export files older than 30 days and sets `export_log.deleted_at`. A file that is already gone still gets `deleted_at`. Paths outside `DATA_DIR` are never deleted (a warning is logged and the row stays). |
| `places-refresh` | daily 04:00 | Re-reads Place Details for up to 200 companies whose places-sourced name, phone or address is 30 days old (`google_places:details` budget; a budget stop ends the batch). Values merge with `mergeField`, so manual edits win. A place that is gone (404) gets its places-sourced phone and address cleared and its name set to `Business in <city>`. Afterwards any company still older than 30 days is purged the same way. `place_id` is kept. |
| `deliverability` | hourly | Per mailbox over the last 7 days (needs at least 20 sends). Pauses at 5% or more hard bounces, or 0.3% or more complaints, and sends one Slack notification. Warns (once per mailbox per day) at 2% / 0.1%. |

## Hard rules these jobs obey

- `suppression` rows are permanent and insert-only. Retention never reads, deletes or changes them, so an address deleted with its lead stays blocked.
- Places content is never exported and only `place_id` is permanent (see AGENTS.md). Rating, review count, reviews and opening hours are never stored; they live only in the Redis cache.
- The pause thresholds follow common mailbox-provider guidance (bounces under 2%, spam complaints under 0.1%, hard limit 0.3%).

## Unpausing a mailbox

1. Find the cause: open Compliance, look at `paused_reason` and the recent bounces. Typical causes: a stale or bought list, a typo-prone enrichment source, missing SPF/DKIM/DMARC, a sending spike.
2. Fix it (remove bad contacts, correct DNS, lower the daily cap).
3. Compliance -> Sending limits -> turn off "Paused" for the mailbox.
4. The check runs hourly on the trailing 7 days, so old bounces can pause the mailbox again at once. If the rate is still at or above the threshold, wait until the window clears or lower the cap first.

## DMARC report checks

- Read the DMARC aggregate (rua) reports weekly for each sending domain. Both SPF and DKIM must align and pass; investigate any unknown source IP.
- Only tighten the policy (`none` -> `quarantine` -> `reject`) after a clean fortnight.
- A sudden rise in failures usually means a DNS change or a spoofing attempt. Pause the mailbox until it is understood.

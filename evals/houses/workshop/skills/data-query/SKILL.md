---
name: data-query
description: Answers a question about orders, parcels, labels or carriers with a query on the reporting database. Use for "how many", "which customers", "since when", a trend, a comparison of carriers or a number for a report.
---

# Answering a question with data

## Ask yourself first

- What decision hangs on the answer? That sets how exact it has to be.
- Which period, which countries, and are test orders in or out?
- Is there a dashboard that already shows it? Then link it and quote it.

## The tables

| Table         | One row per          | Watch out for                                         |
| ------------- | -------------------- | ----------------------------------------------------- |
| `orders`      | order                | Orders 1000 to 1099 are examples; leave them out      |
| `parcels`     | parcel               | An order can have several; count orders with distinct |
| `labels`      | printed label        | A reprint is a new row with the same `parcel_id`      |
| `scans`       | scan by a carrier    | Arrives late, sometimes by a day; `seen_at` is ours   |
| `carrier_log` | request to a carrier | Kept for 30 days                                      |
| `returns`     | return               | Linked to the parcel and not to the order             |

Times are in UTC. Use the warehouse's zone when you group by day, or evening orders land on the wrong date.

## Write the query

1. Start with a count of the rows you think you are using, and compare it with a number you know.
2. Join on ids. Never on names or addresses.
3. Filter in one place, at the top, so that the reader sees what is left out.
4. Limit the period before you join `scans`, which is large.
5. Save a query that somebody will want again in `queries/`, with the question as its first line.

## Report

- The number first, with its period and what is not counted.
- What it is compared with: last month, last year or the other carriers.
- Round to what the reader can use. "About 4 percent" is better than "4.1827 percent".
- One sentence about the doubt that matters most, such as scans that were still missing.
- The query at the end, or a link to it.

If the result surprises you, look for the mistake before you report it. Most surprises are double counting.

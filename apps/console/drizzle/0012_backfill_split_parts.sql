-- Link parts created by "Split" before split_from/split_part existed. Each part's text ends with the marker
-- (Part i of n of "<original title>", split by <name>: <part title>.) and the original has a "split" event
-- whose note lists the part titles, recorded within moments of the parts being created.
UPDATE "requests" AS r
SET "split_part" = jsonb_build_object('index', (x.m)[1]::int, 'of', (x.m)[2]::int, 'title', (x.m)[3])
FROM (
  SELECT "id", regexp_match("text", '\(Part (\d+) of (\d+) of ".*", split by [^:]*: (.*)\.\)\s*$') AS m
  FROM "requests"
  WHERE "split_part" IS NULL
) AS x
WHERE r."id" = x."id" AND x.m IS NOT NULL;
--> statement-breakpoint
UPDATE "requests" AS p
SET "split_from" = (
  SELECT e."request_id"
  FROM "request_events" AS e
  WHERE e."action" = 'split'
    AND e."request_id" <> p."id"
    AND position((p."split_part"->>'title') in coalesce(e."note", '')) > 0
    AND e."at" BETWEEN p."created_at" - interval '1 minute' AND p."created_at" + interval '15 minutes'
  ORDER BY abs(extract(epoch FROM e."at" - p."created_at"))
  LIMIT 1
)
WHERE p."split_part" IS NOT NULL AND p."split_from" IS NULL;

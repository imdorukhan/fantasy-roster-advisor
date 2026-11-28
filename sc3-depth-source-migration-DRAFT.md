# REVIEW ONLY — DO NOT EXECUTE
Proposed future transaction (not a migration file and not applied).
Existing source constraint must be confirmed again before approval.
Forward:
```sql
BEGIN;
ALTER TABLE sc3.nba_depth_chart DROP CONSTRAINT nba_depth_chart_source_check;
ALTER TABLE sc3.nba_depth_chart ADD CONSTRAINT nba_depth_chart_source_check CHECK (
 source = 'https://www.espn.com/nba/depth/_/type/full'
 OR (source = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/' AND injury_marker IS NULL AND espn_id IS NOT NULL)
);
COMMIT;
```
Rollback prerequisite: independently validated complete HTML snapshot restored atomically, no JSON rows remaining. Never relabel JSON as HTML. Restore original constraint only after that prerequisite. Mixed-source snapshots must be rejected by application and transaction validation; this row-level constraint alone cannot enforce that invariant. Requires explicit approval and disposable PostgreSQL acceptance before any live operation.

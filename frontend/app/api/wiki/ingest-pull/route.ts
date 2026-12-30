import { withSession } from '@/lib/api/auth';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { fetchLatestIngestPull } from '@/lib/wiki/ingest-pull';
import { getWikiConfig } from '@/lib/wiki/writer/config';

// ---------------------------------------------------------------------------
// GET /api/wiki/ingest-pull — `{ pull }`, the wiki repo's latest ingest PR or null
//
// Read from GitHub on every call, not from the snapshot: a PR's state changes without any push to
// main. It uses the wiki writer's token, which also needs "Pull requests: read" for this. Its own
// route so that GitHub being down never fails the snapshot read beside it.
// ---------------------------------------------------------------------------

export const GET = withSession(async () => {
  const config = getWikiConfig();
  if (config === undefined) return jsonOk({ pull: null });
  try {
    return jsonOk({ pull: await fetchLatestIngestPull(config) });
  } catch (error) {
    console.error('wiki: could not read the latest ingest PR', error);
    return jsonError(502, 'Could not read the latest ingest PR');
  }
});

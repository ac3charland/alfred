import { jsonOk } from '@/lib/api/responses';

// Built once per deployment and served from the CDN: every tab return waits on this answer, and
// nothing about it varies by request.
export const dynamic = 'force-static';

/**
 * GET /api/deployment — which deployment is live (ALF-297). Public: the id is no secret, and a
 * lapsed session must not hide that the code is old. Null where the build had no id.
 */
export function GET(): Response {
  // The same build-time constant the browser bundle carries, so within one deployment the two
  // can never disagree.
  const id = process.env.NEXT_PUBLIC_DEPLOYMENT_ID;
  return jsonOk({ deploymentId: id === undefined || id === '' ? null : id });
}

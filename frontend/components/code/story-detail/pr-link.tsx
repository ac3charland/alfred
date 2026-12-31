import { ExternalAnchor } from '@/components/atoms/external-anchor';
import { specBlobUrl } from '@/lib/code/links';
import type { CodeStory } from '@/lib/types';

/**
 * The View-in-repo blob URL for a STORY's recorded spec. The URL rule itself is shared with the
 * epic spec modal (`specBlobUrl`); this only sources the coordinates from a joined view row.
 */
export function viewInRepoUrl(story: CodeStory): string | undefined {
  return specBlobUrl({
    repoOwner: story.repo_owner,
    repoName: story.repo_name,
    specPath: story.spec_path,
    specSha: story.spec_sha,
  });
}

/** A PR / repo link row (refinement / implementation / View in repo), shown when present. */
export function PrLink({ label, url }: { label: string; url: string }) {
  return <ExternalAnchor href={url}>{label}</ExternalAnchor>;
}

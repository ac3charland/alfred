import type { ReaderSummaryKind } from '@/lib/types';

/**
 * The four settings the owner chooses between — on a publication's card and on a candidate's "Add
 * as" — each named and told in one line. Three pin a summary kind, described by the question the
 * summariser asks; the first, null, is Auto-pick, where a small model chooses essay or roundup for
 * each post.
 */
export interface SummaryKindOption {
  value: ReaderSummaryKind | null;
  label: string;
  description: string;
}

export const SUMMARY_KIND_OPTIONS: readonly SummaryKindOption[] = [
  { value: null, label: 'Auto-pick', description: 'Essay or Roundup, chosen for each post' },
  { value: 'essay', label: 'Essay', description: 'What’s new, the evidence, the argument' },
  { value: 'roundup', label: 'Roundup', description: 'Highlights, and the links worth reading' },
  {
    value: 'alerts',
    label: 'Alerts',
    description: 'Only sales, security, actions, changes — else archived',
  },
];

/** A setting's display name. */
export function summaryKindLabel(kind: ReaderSummaryKind | null): string {
  return SUMMARY_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? 'Auto-pick';
}

/**
 * The kind a publication is pinned to, or null on Auto-pick — which is also how a stored kind this
 * app doesn't know reads. Not `summaryKindOf`, which reads a POST's kind: there null means a
 * summary from before kinds existed, an essay.
 */
export function pinnedKindOf(publication: {
  summary_kind: string | null;
}): ReaderSummaryKind | null {
  return (
    SUMMARY_KIND_OPTIONS.find((option) => option.value === publication.summary_kind)?.value ?? null
  );
}

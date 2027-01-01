import type { SeededSpecs } from '@/lib/stores/use-code-loads';

/**
 * Test and story fixtures only. The store's rows carry no spec text, so a fixture that wants a
 * ticket or epic to show one names it here and hands the result to `CodeProvider`'s `initialSpecs`.
 */
export type WithSpec<Row> = Row & { spec_markdown?: string | null };

export function specSeeds(
  rows: readonly {
    item_id?: string | null;
    id?: string;
    spec_sha: string | null;
    spec_markdown?: string | null;
  }[],
): SeededSpecs {
  return Object.fromEntries(
    rows.flatMap((row) => {
      const id = row.item_id ?? row.id;
      return id === undefined || row.spec_markdown === undefined
        ? []
        : [[id, { sha: row.spec_sha, text: row.spec_markdown }]];
    }),
  );
}

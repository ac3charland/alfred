import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/lib/database.types';
import type { CodeStory, Epic, Item, Project } from '@/lib/types';

/**
 * An in-memory Supabase holding real rows, for the suites over `lib/data/agent-tickets.ts`. Its
 * rules are about which rows a query matches, which a chain that returns one canned result per
 * table can't show. It answers only the filters that file uses. Test-only.
 */

type Row = Record<string, unknown>;

export interface AgentTicketRows {
  projects: Partial<Project>[];
  epics: Partial<Epic>[];
  items: Partial<Item>[];
  stories: Partial<CodeStory>[];
}

export interface AgentTicketDouble {
  client: SupabaseClient<Database>;
  /** The live rows: a filing appends to `rows.items`. */
  rows: AgentTicketRows;
  /** Every `select` sent, by table, so a test can see which columns were asked for. */
  selects: { table: string; columns: string }[];
  /** Runs just before an insert's unique check, standing in for a concurrent call. */
  beforeInsert: (() => void) | undefined;
  /** Fail every query, as when the database is unreachable. */
  isDown: boolean;
}

/** SQL `ilike`: `%` and PostgREST's `*` match any run, `_` one character, `\` escapes. */
function matchesPattern(value: unknown, pattern: string): boolean {
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern.charAt(index);
    if (char === '%' || char === '*') source += '.*';
    else if (char === '_') source += '.';
    else {
      const literal = char === '\\' ? pattern.charAt((index += 1)) : char;
      source += literal.replace(/[$()*+.?[\\\]^{|}]/, String.raw`\$&`);
    }
  }
  return new RegExp(`^${source}$`, 'is').test(String(value));
}

export function makeAgentTicketDouble(seed: Partial<AgentTicketRows> = {}): AgentTicketDouble {
  const rows: AgentTicketRows = { projects: [], epics: [], items: [], stories: [], ...seed };

  const read = (table: string): Row[] => {
    if (table === 'projects') return rows.projects;
    if (table === 'epics') return rows.epics;
    if (table === 'items') return rows.items;
    if (table === 'v_code_stories') return rows.stories;
    if (table === 'task_items') {
      const inFactory = new Set(rows.stories.map((story) => story.item_id));
      return rows.items.filter((item) => !inFactory.has(item.id));
    }
    throw new Error(`the double has no table ${table}`);
  };

  const double: AgentTicketDouble = {
    client: undefined as unknown as SupabaseClient<Database>,
    rows,
    selects: [],
    beforeInsert: undefined,
    isDown: false,
  };

  const failure = { data: null, count: null, error: { message: 'connection refused to db.host' } };

  const select = (table: string, columns: string, options?: { head?: boolean }) => {
    double.selects.push({ table, columns });
    let matched = read(table);
    const names = columns.split(',').map((column) => column.trim());
    const resolve = () => {
      if (double.isDown) return failure;
      const projected = matched.map((row) =>
        Object.fromEntries(names.map((name) => [name, row[name]])),
      );
      return {
        data: options?.head === true ? null : projected,
        count: options?.head === true ? matched.length : null,
        error: null,
      };
    };
    const narrow = (keep: (row: Row) => boolean) => {
      matched = matched.filter((row) => keep(row));
      return makeChain();
    };
    // A real promise with the builder methods hung off it, as in `supabase-route-double`.
    const makeChain = (): Promise<unknown> =>
      Object.assign(Promise.resolve(resolve()), {
        eq: (column: string, value: unknown) => narrow((row) => row[column] === value),
        is: (column: string, value: unknown) => narrow((row) => (row[column] ?? null) === value),
        gte: (column: string, value: string) => narrow((row) => String(row[column]) >= value),
        ilike: (column: string, pattern: string) =>
          narrow((row) => matchesPattern(row[column], pattern)),
        not: (column: string, _operator: 'in', list: string) => {
          const excluded = new Set(list.replaceAll(/[()]/g, '').split(','));
          return narrow((row) => !excluded.has(String(row[column])));
        },
        order: (column: string, { ascending }: { ascending: boolean }) => {
          const rank = (row: Row) => row[column] as string | number;
          matched = matched.toSorted(
            (a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0) * (ascending ? 1 : -1),
          );
          return makeChain();
        },
        limit: (count: number) => {
          matched = matched.slice(0, count);
          return makeChain();
        },
      });
    return makeChain();
  };

  const insert = (row: Partial<Item>) => {
    if (double.isDown) return Promise.resolve(failure);
    double.beforeInsert?.();
    // The unique index on (source_session_id, lower(title)).
    const isRefiled = rows.items.some(
      (item) =>
        item.source_session_id != null &&
        item.source_session_id === row.source_session_id &&
        item.title?.toLowerCase() === row.title?.toLowerCase(),
    );
    if (isRefiled) {
      return Promise.resolve({ error: { code: '23505', message: 'items_agent_dedupe' } });
    }
    rows.items.push({
      id: `filed-${String(rows.items.length)}`,
      created_at: new Date().toISOString(),
      ...row,
    });
    return Promise.resolve({ error: null });
  };

  double.client = {
    from: (table: string) => ({
      select: (columns: string, options?: { head?: boolean }) => select(table, columns, options),
      insert,
    }),
  } as unknown as SupabaseClient<Database>;
  return double;
}

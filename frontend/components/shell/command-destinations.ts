import { projectBoardHref } from '@/lib/code/board-links';
import { rankField } from '@/lib/rank-field';
import type { Folder, Project } from '@/lib/types';
import { WIKI_SECTIONS, WIKI_SECTION_LABELS } from '@/lib/wiki/sections';

/**
 * ⌘K command palette — the pure filter/rank/group layer, kept free of React and the DOM so the
 * matching rules are exhaustively unit-testable on their own (the direct sibling of
 * `search-results.ts`). The palette component just renders whatever `buildDestinations` returns.
 *
 * Unlike ⌘P content search, ⌘K lists navigation *destinations*: the modules, the cross-cutting
 * views, the Comms surfaces, every folder, and every project. An empty query lists them all, so
 * the palette doubles as a browsable "where can I go?" menu.
 */

/** The destination groups, in display + keyboard-traversal order. */
export type DestinationGroup = 'go' | 'comms' | 'reader' | 'wiki' | 'folders' | 'projects';

/**
 * A stable icon token per destination, resolved to a concrete lucide icon by the component —
 * kept as a string here so this module stays DOM-free.
 */
export type DestinationIcon =
  | 'tasks'
  | 'inbox'
  | 'priority'
  | 'today'
  | 'plan'
  | 'habits'
  | 'completed'
  | 'code'
  | 'dashboard'
  | 'backlog'
  | 'needs-human-action'
  | 'comms'
  | 'people'
  | 'rubric'
  | 'examples'
  | 'reader'
  | 'docs'
  | 'wiki'
  | 'concepts'
  | 'entities'
  | 'sources'
  | 'questions'
  | 'folder'
  | 'project';

/** A single navigation destination, normalized across the static + dynamic sources. */
export interface Destination {
  /** Stable id, unique across all groups — the `aria-activedescendant` target. */
  id: string;
  group: DestinationGroup;
  label: string;
  /** The client-side destination view (ViewLink / pushState convention). */
  href: string;
  icon: DestinationIcon;
  /** Projects carry their 3-char key: shown as a pill and matched as a secondary field. */
  key?: string;
}

/** The grouped output — each group's matches in ranked order. */
export interface GroupedDestinations {
  go: Destination[];
  comms: Destination[];
  reader: Destination[];
  wiki: Destination[];
  folders: Destination[];
  projects: Destination[];
}

/**
 * The static Go-to destinations, known at build time. Order here is the group's natural order —
 * preserved for empty queries and used to break ranking ties.
 */
const STATIC_DESTINATIONS: readonly Destination[] = [
  { id: 'go-tasks', group: 'go', label: 'Tasks', href: '/', icon: 'tasks' },
  { id: 'go-inbox', group: 'go', label: 'Inbox', href: '/?view=inbox', icon: 'inbox' },
  { id: 'go-priority', group: 'go', label: 'Priority', href: '/priority', icon: 'priority' },
  { id: 'go-today', group: 'go', label: 'Today', href: '/today', icon: 'today' },
  { id: 'go-plan', group: 'go', label: 'Week Plan', href: '/plan', icon: 'plan' },
  { id: 'go-habits', group: 'go', label: 'Habits', href: '/habits', icon: 'habits' },
  { id: 'go-completed', group: 'go', label: 'Completed', href: '/completed', icon: 'completed' },
  { id: 'go-code', group: 'go', label: 'Code', href: '/code', icon: 'code' },
  // The Dashboard leads the Code destinations — it is the module's landing view, and this order
  // mirrors the sidebar's.
  {
    id: 'go-dashboard',
    group: 'go',
    label: 'Dashboard',
    href: '/code/dashboard',
    icon: 'dashboard',
  },
  {
    id: 'go-needs-human-action',
    group: 'go',
    label: 'Needs human action',
    href: '/code/needs-human-action',
    icon: 'needs-human-action',
  },
  { id: 'go-backlog', group: 'go', label: 'Backlog', href: '/code/backlog', icon: 'backlog' },
];

/**
 * The Comms module's four destinations, in the sidebar's own order — the queue first (the
 * module's default view), then the three surfaces the owner edits by hand. Their own group
 * rather than four more rows in "Go to": the settings pages are a coherent set, and burying
 * "Rubric" between "Backlog" and a folder name makes the module read as a stray view.
 */
const COMMS_DESTINATIONS: readonly Destination[] = [
  { id: 'comms-queue', group: 'comms', label: 'Queue', href: '/comms', icon: 'comms' },
  { id: 'comms-people', group: 'comms', label: 'People', href: '/comms/people', icon: 'people' },
  { id: 'comms-rubric', group: 'comms', label: 'Rubric', href: '/comms/rubric', icon: 'rubric' },
  {
    id: 'comms-examples',
    group: 'comms',
    label: 'Examples',
    href: '/comms/examples',
    icon: 'examples',
  },
];

/**
 * The Reader module's four destinations, in the sidebar's own order — the reading list first
 * (the module's default view), then Specs & spikes, the archive and the publications roster. Their own group
 * for the same reason Comms gets one: a coherent set of module surfaces, not more rows
 * bolted onto "Go to". They share the `reader` icon token — the module has little per-surface
 * iconography — except Specs & spikes, which wears its nav entry's.
 */
const READER_DESTINATIONS: readonly Destination[] = [
  { id: 'reader-list', group: 'reader', label: 'Reading list', href: '/reader', icon: 'reader' },
  {
    id: 'reader-docs',
    group: 'reader',
    label: 'Specs & spikes',
    href: '/reader/docs',
    icon: 'docs',
  },
  {
    id: 'reader-archive',
    group: 'reader',
    label: 'Archive',
    href: '/reader/archive',
    icon: 'reader',
  },
  {
    id: 'reader-publications',
    group: 'reader',
    label: 'Publications',
    href: '/reader/publications',
    icon: 'reader',
  },
];

/**
 * The Wiki module's five destinations, in the sidebar's own order — the whole index first, then
 * the four sections, named and ordered by `lib/wiki/sections.ts` so ⌘K and the sidebar cannot
 * disagree. Each section's icon token is its own name, the one its nav entry uses.
 */
const WIKI_DESTINATIONS: readonly Destination[] = [
  { id: 'wiki-all', group: 'wiki', label: 'Wiki', href: '/wiki', icon: 'wiki' },
  ...WIKI_SECTIONS.map(
    (section): Destination => ({
      id: `wiki-${section}`,
      group: 'wiki',
      label: WIKI_SECTION_LABELS[section].plural,
      href: `/wiki/${section}`,
      icon: section,
    }),
  ),
];

/** Trim + lowercase so matching is whitespace- and case-insensitive. */
function normalize(query: string): string {
  return query.trim().toLowerCase();
}

/**
 * A destination's best rank against the query: the lower of its label rank and (for projects) its
 * key rank, so `ALF` surfaces the project whose key is `ALF` even when the name doesn't match.
 * `null` drops it from the results.
 */
function rankDestination(query: string, destination: Destination): number | null {
  const labelRank = rankField(query, destination.label);
  const keyRank = destination.key === undefined ? null : rankField(query, destination.key);
  if (labelRank === null && keyRank === null) return null;
  return Math.min(labelRank ?? Number.POSITIVE_INFINITY, keyRank ?? Number.POSITIVE_INFINITY);
}

/**
 * Filter + rank one group's destinations. An empty query keeps the whole group in natural order;
 * otherwise non-matches drop and matches sort by rank (prefix before substring), ties broken by
 * natural order via a stable sort.
 */
function filterGroup(query: string, destinations: readonly Destination[]): Destination[] {
  if (query === '') return [...destinations];
  const scored = destinations
    .map((destination) => ({ destination, rank: rankDestination(query, destination) }))
    .filter((entry): entry is { destination: Destination; rank: number } => entry.rank !== null);
  // Stable sort: prefix (0) before substring (1), ties keep the group's natural order.
  scored.sort((a, b) => a.rank - b.rank);
  return scored.map((entry) => entry.destination);
}

/** A folder becomes a Folders-group destination routing to its view. */
function folderDestination(folder: Folder): Destination {
  return {
    id: `folder-${folder.id}`,
    group: 'folders',
    label: folder.name,
    href: `/folders/${folder.id}`,
    icon: 'folder',
  };
}

/** A project becomes a Projects-group destination routing to its board, carrying its key pill. */
function projectDestination(project: Project): Destination {
  return {
    id: `project-${project.id}`,
    group: 'projects',
    label: project.name,
    href: projectBoardHref(project.id),
    icon: 'project',
    key: project.key,
  };
}

/**
 * Filter, rank, and group the destinations against `query`. Pure: the store snapshots in →
 * grouped, ranked destinations out. An empty (or whitespace-only) query returns every
 * destination grouped in natural order — the palette's browse mode.
 *
 * Folders/projects keep the store's existing order (their natural tie-break); projects match on
 * their `key` as well as their name.
 */
export function buildDestinations(
  query: string,
  folders: readonly Folder[],
  projects: readonly Project[],
): GroupedDestinations {
  const q = normalize(query);
  return {
    go: filterGroup(q, STATIC_DESTINATIONS),
    comms: filterGroup(q, COMMS_DESTINATIONS),
    reader: filterGroup(q, READER_DESTINATIONS),
    wiki: filterGroup(q, WIKI_DESTINATIONS),
    folders: filterGroup(
      q,
      folders.map((folder) => folderDestination(folder)),
    ),
    projects: filterGroup(
      q,
      projects.map((project) => projectDestination(project)),
    ),
  };
}

/** Every group concatenated into one ordered list for ↑/↓ keyboard navigation. */
export function flattenDestinations(grouped: GroupedDestinations): Destination[] {
  return [
    ...grouped.go,
    ...grouped.comms,
    ...grouped.reader,
    ...grouped.wiki,
    ...grouped.folders,
    ...grouped.projects,
  ];
}

/** A stable DOM id for a destination's `<li role="option">` (for `aria-activedescendant`). */
export function destinationDomId(destination: Destination): string {
  return `command-destination-${destination.id}`;
}

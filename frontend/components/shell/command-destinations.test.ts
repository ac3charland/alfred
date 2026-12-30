import {
  buildDestinations,
  destinationDomId,
  flattenDestinations,
} from '@/components/shell/command-destinations';
import type { Folder, Project } from '@/lib/types';

function makeFolder(overrides: Partial<Folder> = {}): Folder {
  return {
    id: 'f1',
    name: 'A folder',
    created_at: '2025-01-01T00:00:00Z',
    sort_order: 1,
    description: null,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'A project',
    key: 'PRJ',
    created_at: '2025-01-01T00:00:00Z',
    github_url: null,
    ref_seq: 0,
    repo_name: 'repo',
    repo_owner: 'owner',
    color: null,
    description: null,
    cloud_environment: null,
    exclude_from_pr_ratio: false,
    ...overrides,
  };
}

describe('buildDestinations', () => {
  it('lists every destination for an empty / whitespace query, grouped in natural order', () => {
    const folders = [makeFolder({ id: 'fa', name: 'Software' })];
    const projects = [makeProject({ id: 'pa', name: 'Alfred', key: 'ALF' })];
    const grouped = buildDestinations(' '.repeat(3), folders, projects);

    expect(grouped.go.map((d) => d.label)).toEqual([
      'Tasks',
      'Inbox',
      'Priority',
      'Today',
      'Week Plan',
      'Habits',
      'Completed',
      'Code',
      'Dashboard',
      'Needs human action',
      'Backlog',
    ]);
    expect(grouped.comms.map((d) => d.label)).toEqual(['Queue', 'People', 'Rubric', 'Examples']);
    expect(grouped.reader.map((d) => d.label)).toEqual([
      'Reading list',
      'Specs & spikes',
      'Archive',
      'Publications',
    ]);
    expect(grouped.wiki.map((d) => d.label)).toEqual([
      'Wiki',
      'Concepts',
      'Entities',
      'Sources',
      'Questions',
    ]);
    expect(grouped.folders.map((d) => d.label)).toEqual(['Software']);
    expect(grouped.projects.map((d) => d.label)).toEqual(['Alfred']);
  });

  it('routes the Dashboard ahead of Needs human action, mirroring the sidebar', () => {
    const { go } = buildDestinations('', [], []);
    const dashboardIndex = go.findIndex((destination) => destination.label === 'Dashboard');

    expect(go[dashboardIndex]).toMatchObject({ href: '/code/dashboard', icon: 'dashboard' });
    expect(dashboardIndex).toBeLessThan(
      go.findIndex((destination) => destination.label === 'Needs human action'),
    );
  });

  it('emits the four Comms destinations with their hrefs and icon tokens', () => {
    const grouped = buildDestinations('', [], []);
    expect(grouped.comms.map((d) => [d.href, d.icon])).toEqual([
      ['/comms', 'comms'],
      ['/comms/people', 'people'],
      ['/comms/rubric', 'rubric'],
      ['/comms/examples', 'examples'],
    ]);
  });

  it('filters the Comms group like any other', () => {
    expect(buildDestinations('rubr', [], []).comms.map((d) => d.label)).toEqual(['Rubric']);
    expect(buildDestinations('zzz', [], []).comms).toHaveLength(0);
  });

  it('emits the Reader destinations with their hrefs and icon tokens', () => {
    const grouped = buildDestinations('', [], []);
    expect(grouped.reader.map((d) => [d.href, d.icon])).toEqual([
      ['/reader', 'reader'],
      ['/reader/docs', 'docs'],
      ['/reader/archive', 'reader'],
      ['/reader/publications', 'reader'],
    ]);
  });

  it('emits the five Wiki destinations with their hrefs and icon tokens', () => {
    const grouped = buildDestinations('', [], []);
    expect(grouped.wiki.map((d) => [d.href, d.icon])).toEqual([
      ['/wiki', 'wiki'],
      ['/wiki/concepts', 'concepts'],
      ['/wiki/entities', 'entities'],
      ['/wiki/sources', 'sources'],
      ['/wiki/questions', 'questions'],
    ]);
  });

  it('filters the Wiki group like any other', () => {
    expect(buildDestinations('con', [], []).wiki.map((d) => d.label)).toEqual(['Concepts']);
    expect(buildDestinations('zzz', [], []).wiki).toHaveLength(0);
  });

  it('filters the Reader group like any other', () => {
    expect(buildDestinations('archiv', [], []).reader.map((d) => d.label)).toEqual(['Archive']);
    expect(buildDestinations('zzz', [], []).reader).toHaveLength(0);
  });

  it('emits correct hrefs for the static go-to destinations', () => {
    const grouped = buildDestinations('', [], []);
    const byLabel = Object.fromEntries(grouped.go.map((d) => [d.label, d.href]));
    expect(byLabel).toEqual({
      Tasks: '/',
      Inbox: '/?view=inbox',
      Priority: '/priority',
      Today: '/today',
      'Week Plan': '/plan',
      Habits: '/habits',
      Completed: '/completed',
      Code: '/code',
      Dashboard: '/code/dashboard',
      'Needs human action': '/code/needs-human-action',
      Backlog: '/code/backlog',
    });
  });

  it('routes a folder to /folders/{id} and a project to /code/{id} with its key pill', () => {
    const grouped = buildDestinations('', [makeFolder({ id: 'fa' })], [makeProject({ id: 'pa' })]);
    expect(grouped.folders[0]?.href).toBe('/folders/fa');
    expect(grouped.projects[0]?.href).toBe('/code/pa');
    expect(grouped.projects[0]?.key).toBe('PRJ');
  });

  it('filters case-insensitively across all groups, dropping non-matches', () => {
    const folders = [
      makeFolder({ id: 'fa', name: 'Software' }),
      makeFolder({ id: 'fb', name: 'Hardware' }),
    ];
    const projects = [
      makeProject({ id: 'pa', name: 'Software Factory', key: 'SFT' }),
      makeProject({ id: 'pb', name: 'Alfred', key: 'ALF' }),
    ];
    const grouped = buildDestinations('SOFT', folders, projects);

    expect(grouped.go).toHaveLength(0);
    expect(grouped.comms).toHaveLength(0);
    expect(grouped.folders.map((d) => d.label)).toEqual(['Software']);
    expect(grouped.projects.map((d) => d.label)).toEqual(['Software Factory']);
  });

  it('ranks label-prefix matches above label-substring matches', () => {
    const folders = [
      makeFolder({ id: 'sub', name: 'My fire drill' }),
      makeFolder({ id: 'pre', name: 'Fire escape' }),
    ];
    const grouped = buildDestinations('fire', folders, []);
    expect(grouped.folders.map((d) => d.id)).toEqual(['folder-pre', 'folder-sub']);
  });

  it('matches a project on its key as well as its name', () => {
    const projects = [
      makeProject({ id: 'pa', name: 'Alfred', key: 'ALF' }),
      makeProject({ id: 'pb', name: 'Beacon', key: 'BCN' }),
    ];
    const grouped = buildDestinations('alf', [], projects);
    expect(grouped.projects.map((d) => d.id)).toEqual(['project-pa']);
  });

  it('surfaces the Week Plan destination, with its own icon token', () => {
    const grouped = buildDestinations('week', [], []);
    expect(grouped.go.map((d) => d.id)).toEqual(['go-plan']);
    expect(grouped.go[0]?.href).toBe('/plan');
    expect(grouped.go[0]?.icon).toBe('plan');
  });

  it('surfaces the Today destination, with its own icon token', () => {
    const grouped = buildDestinations('today', [], []);
    expect(grouped.go.map((d) => d.id)).toEqual(['go-today']);
    expect(grouped.go[0]?.href).toBe('/today');
    expect(grouped.go[0]?.icon).toBe('today');
  });

  it('keeps a group header only for groups with at least one match', () => {
    const grouped = buildDestinations('priority', [makeFolder()], [makeProject()]);
    expect(grouped.go.map((d) => d.label)).toEqual(['Priority']);
    expect(grouped.comms).toHaveLength(0);
    expect(grouped.reader).toHaveLength(0);
    expect(grouped.wiki).toHaveLength(0);
    expect(grouped.folders).toHaveLength(0);
    expect(grouped.projects).toHaveLength(0);
  });
});

describe('flattenDestinations', () => {
  it('concatenates go → comms → reader → wiki → folders → projects in order', () => {
    const grouped = buildDestinations(
      '',
      [makeFolder({ id: 'fa', name: 'Software' })],
      [makeProject({ id: 'pa', name: 'Alfred' })],
    );
    const flat = flattenDestinations(grouped);
    expect(flat.map((d) => d.group)).toEqual([
      ...Array.from({ length: 11 }, () => 'go'),
      ...Array.from({ length: 4 }, () => 'comms'),
      ...Array.from({ length: 4 }, () => 'reader'),
      ...Array.from({ length: 5 }, () => 'wiki'),
      'folders',
      'projects',
    ]);
    expect(flat.at(-1)?.label).toBe('Alfred');
  });
});

describe('destinationDomId', () => {
  it('produces a stable, unique id per destination', () => {
    const grouped = buildDestinations('', [makeFolder({ id: 'fa' })], [makeProject({ id: 'pa' })]);
    expect(grouped.folders.map((d) => destinationDomId(d))).toEqual([
      'command-destination-folder-fa',
    ]);
    expect(grouped.projects.map((d) => destinationDomId(d))).toEqual([
      'command-destination-project-pa',
    ]);
  });
});

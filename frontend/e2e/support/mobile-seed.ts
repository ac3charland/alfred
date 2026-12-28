/**
 * The rich phone-layout seed: long titles and one long unbroken token in every module, so a
 * layout that lets user text set its own width fails visibly (see mobile-invariants.spec.ts).
 */
import {
  type SeedState,
  localDaysAgo,
  localToday,
  makeCodeStory,
  makeCommAccount,
  makeCommCorrection,
  makeCommHandle,
  makeCommHealth,
  makeCommMessage,
  makeCommPerson,
  makeCommRubric,
  makeCommVerdict,
  makeEpic,
  makeFolder,
  makeHabit,
  makeHabitEntry,
  makeItem,
  makeProject,
  makeProjectDoc,
  makeReaderPublication,
  makeWeeklyPlan,
  makeWikiPage,
  readerFixtureSet,
  wikiWebFixtureSet,
} from './constants';

const LONG =
  'Renegotiate the annual homeowners insurance policy before the renewal deadline and compare three carriers';
const TOKEN = 'supercalifragilisticexpialidocious_configuration_override_flag_ENABLE_EVERYTHING_v2';
const URL_LONG = `https://example.com/${'a-very-long-path-segment'.repeat(5)}`;

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const F_HOME = uid(1);
const F_WORK = uid(2);
export const P_ALF = uid(10);
const P_RLP = uid(11);
const E1 = uid(20);
const E2 = uid(21);
const E3 = uid(22);

const today = () => localToday();
const daysAhead = (n: number) => localDaysAgo(-n);

export function tasksSeed(): SeedState {
  const folders = [
    makeFolder('Household admin', { id: F_HOME, description: 'Bills, repairs and renewals.' }),
    makeFolder('Work', { id: F_WORK }),
    makeFolder(
      'A folder with an extraordinarily long name that nobody would sensibly ever choose',
      {
        id: uid(3),
      },
    ),
    makeFolder('Reading', { id: uid(4) }),
  ];
  const parent = uid(100);
  const task = (title: string, extra: Parameters<typeof makeItem>[1] = {}) =>
    makeItem(title, { item_type: 'task', folder_id: F_HOME, ...extra });
  const items = [
    task(LONG, {
      id: parent,
      priority: 'high',
      due_date: today(),
      due_time: '17:30',
      notes: `Call Dana first.\nThen compare quotes: ${URL_LONG}`,
      source_url: URL_LONG,
    }),
    task('Gather current policy documents', {
      parent_id: parent,
      id: uid(101),
      priority: 'medium',
    }),
    task('Get quotes from three carriers and write down every exclusion that differs', {
      parent_id: parent,
      id: uid(102),
      due_date: daysAhead(2),
    }),
    task('Ask about flood rider', { parent_id: uid(102) }),
    task(TOKEN, { priority: 'medium', due_date: localDaysAgo(3) }),
    task('Water the plants', {
      priority: 'low',
      due_date: today(),
      recurrence: { freq: 'weekly', interval: 1, byweekday: ['MO'], end: { type: 'never' } },
    }),
    task('Replace furnace filter', {
      due_date: daysAhead(5),
      recurrence: { freq: 'monthly', interval: 3, end: { type: 'never' } },
    }),
    task('Pay property tax', { priority: 'high', due_date: localDaysAgo(1) }),
    makeItem('Prepare the quarterly roadmap review deck', {
      item_type: 'task',
      folder_id: F_WORK,
      priority: 'high',
      due_date: today(),
      due_time: '09:00',
    }),
    makeItem('Reply to the vendor', { item_type: 'task', folder_id: F_WORK, priority: 'low' }),
    makeItem('Book flights', {
      item_type: 'task',
      folder_id: F_WORK,
      status: 'completed',
      completed_at: new Date().toISOString(),
    }),
    makeItem(`${LONG} (last year)`, {
      item_type: 'task',
      folder_id: F_HOME,
      status: 'completed',
      completed_at: new Date(Date.now() - 86_400_000 * 2).toISOString(),
      priority: 'high',
    }),
    // Inbox
    makeItem('Look into the thing about the water heater making noise'),
    makeItem(LONG, {
      item_type: 'task',
      priority: 'high',
      due_date: daysAhead(1),
      folder_id: null,
    }),
    makeItem(TOKEN),
    makeItem('Add dark mode to the settings page', {
      item_type: 'code',
      intended_project_id: P_ALF,
      intended_epic_id: E1,
    }),
    makeItem('Note: spaced repetition beats cramming', {
      item_type: 'knowledge',
      notes: 'From Brain Rules.',
    }),
    makeItem('Is a cold-climate heat pump worth it for our Chicago house?', {
      item_type: 'research',
    }),
    makeItem('Cities are getting quieter', { item_type: 'article', source_url: URL_LONG }),
  ];
  return {
    folders,
    items,
    projects: [makeProject('alfred', { id: P_ALF, key: 'ALF' })],
    epics: [makeEpic('Code module', { id: E1, project_id: P_ALF })],
  };
}

const PLAN_HTML = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:sans-serif;background:#111;color:#eee;padding:16px}table{border-collapse:collapse}td,th{border:1px solid #555;padding:6px}</style></head><body><h1>Week of the big renewal</h1><p>Focus: insurance, roadmap, and sleep.</p><table><tr><th>Day</th><th>Deep work</th><th>Errands</th><th>Exercise</th></tr><tr><td>Monday</td><td>Roadmap deck</td><td>Insurance call</td><td>Run 5k</td></tr><tr><td>Tuesday</td><td>Code review</td><td>Plants</td><td>Lift</td></tr></table><ul><li>${LONG}</li></ul></body></html>`;

/** The tasks seed plus an uploaded week plan, for /plan. */
export function planSeed(): SeedState {
  return {
    ...tasksSeed(),
    weeklyPlans: [makeWeeklyPlan(PLAN_HTML, { uploaded_at: new Date().toISOString() })],
  };
}

export function habitsSeed(): SeedState {
  const habits = [
    makeHabit('Morning routine', {
      id: uid(300),
      started_on: localDaysAgo(60),
      criteria: [
        { key: 'wake', label: 'Up by 6:15', kind: 'time', target: 375, comparator: 'lte' },
        { key: 'light', label: 'Outside for light', kind: 'boolean' },
        { key: 'water', label: 'Glasses of water', kind: 'count', target: 3, comparator: 'gte' },
      ],
    }),
    makeHabit(
      'Read something long-form and genuinely difficult for at least thirty minutes every evening',
      {
        id: uid(301),
        started_on: localDaysAgo(40),
        active_days: [1, 2, 3, 4, 5],
        allowance: 2,
      },
    ),
    makeHabit(TOKEN, { id: uid(302), started_on: localDaysAgo(10) }),
  ];
  const statuses = ['met', 'met', 'partial', 'met', 'missed', 'met', 'skipped'] as const;
  const habitEntries = habits
    .slice(0, 2)
    .flatMap((h) =>
      Array.from({ length: 30 }, (_, i) =>
        makeHabitEntry(h.id, localDaysAgo(i + 1), { status: statuses[i % 7] ?? 'met' }),
      ),
    );
  return { habits, habitEntries };
}

export function codeSeed(): SeedState {
  const projects = [
    makeProject('alfred', { id: P_ALF, key: 'ALF', description: `The task system. ${URL_LONG}` }),
    makeProject('realplay-platform-with-a-remarkably-long-repository-name', {
      id: P_RLP,
      key: 'RLP',
    }),
  ];
  const epics = [
    makeEpic('Communication Firewall', {
      id: E1,
      project_id: P_ALF,
      ref_number: 1,
      ref: 'ALF-1',
      notes: 'Default deny.',
    }),
    makeEpic(
      'A very long epic name about consolidating every cron trigger into a single scheduler',
      { id: E2, project_id: P_ALF, ref_number: 2, ref: 'ALF-2' },
    ),
    makeEpic('Platform', { id: E3, project_id: P_RLP, ref_number: 1, ref: 'RLP-1' }),
  ];
  const states = [
    'needs_refinement',
    'in_refinement',
    'ready_for_dev',
    'in_development',
    'in_agent_review',
    'ready_for_review',
    'done',
    'blocked',
    'abandoned',
  ] as const;
  const titles = [
    'Draft the inbound filter spec',
    LONG,
    'Implement the allow-list parser',
    TOKEN,
    'Add retries to the Gmail poller',
    'Bug: the board overflows horizontally on a phone when an epic name is long',
    'Ship the digest email',
    'Spike: consolidate the cron triggers',
    'Old abandoned idea',
  ];
  const items = [];
  const codeItems = [];
  for (let i = 0; i < 14; i++) {
    const s = states[i % states.length] ?? 'ready_for_dev';
    const rlp = i >= 12;
    const id = uid(400 + i);
    items.push(
      makeItem(titles[i % titles.length] ?? 'Story', {
        id,
        item_type: 'code',
        notes: i === 2 ? `Parser notes.\n\n${URL_LONG}\n\n${TOKEN}` : null,
      }),
    );
    codeItems.push(
      makeCodeStory({
        item_id: id,
        project_id: rlp ? P_RLP : P_ALF,
        epic_id: rlp ? E3 : i % 4 === 3 ? E2 : E1,
        ref_number: 10 + i,
        ref: `${rlp ? 'RLP' : 'ALF'}-${String(10 + i)}`,
        factory_state: s,
        priority: i + 1,
        done_at: s === 'done' ? new Date(Date.now() - 86_400_000 * (i % 5)).toISOString() : null,
        blocked_reason:
          s === 'blocked'
            ? 'Waiting on the owner to provide an API key for the mail provider.'
            : null,
        blocked_from: s === 'blocked' ? 'in_development' : null,
        spec_path: i === 2 ? 'docs/specs/ALF-12.html' : null,
        spec_markdown:
          i === 2
            ? `<!doctype html><html><body><h1>Allow-list parser spec</h1><p>Default-deny anything unmatched. ${LONG}</p></body></html>`
            : null,
        refinement_pr_url:
          i === 2 || i === 5 ? 'https://github.com/ac3charland/alfred/pull/12' : null,
        implementation_pr_url: i === 5 ? 'https://github.com/ac3charland/alfred/pull/13' : null,
        lane: i % 3 === 0 ? 'local' : 'human',
      }),
    );
  }
  return { projects, epics, items, codeItems };
}

export function commsSeed(): SeedState {
  const personal = makeCommAccount('personal', {
    id: uid(500),
    last_seen_at: new Date().toISOString(),
  });
  const work = makeCommAccount('RealPlay work mailbox with a long label', {
    id: uid(501),
    last_error: 'IMAP authentication failed: invalid credentials for user',
    last_error_at: new Date().toISOString(),
  });
  const imsg = makeCommAccount('iMessage', { id: uid(502), kind: 'imessage', home: 'daemon' });
  const dana = makeCommPerson('Dana Whitfield', { id: uid(510), notes: 'Finance lead.' });
  const long = makeCommPerson(
    'Bartholomew Maximilian Featherstonehaugh-Worthington of Accounts Payable',
    {
      id: uid(511),
      priority: 'high',
      notes: LONG,
    },
  );
  const msg = (
    n: number,
    tier: 'asap' | 'today' | 'whenever' | 'fyi',
    acct: string,
    extra: Parameters<typeof makeCommMessage>[1],
  ) =>
    makeCommMessage(acct, {
      id: uid(520 + n),
      tier,
      judged_by: 'model',
      verdict_id: uid(560 + n),
      classified_at: new Date().toISOString(),
      ...extra,
    });
  const messages = [
    msg(1, 'asap', work.id, {
      sender_handle: 'dana@realplay.example',
      sender_name: 'Dana Whitfield',
      subject: `Q3 invoice — ${LONG}`,
      body: `Can you approve the Q3 invoice before 5pm? ${URL_LONG}`,
      ask: 'Needs the Q3 invoice approved before the 5pm billing run.',
      rfc822_message_id: '<q3@realplay.example>',
    }),
    msg(2, 'today', imsg.id, {
      sender_handle: '+15550119876',
      sender_name: 'Mom',
      body: 'Are you coming Sunday?',
      ask: 'Asking whether you are coming Sunday.',
    }),
    msg(3, 'today', personal.id, {
      sender_handle: `${TOKEN}@example.com`,
      subject: TOKEN,
      body: TOKEN,
      ask: `Wants ${TOKEN} enabled.`,
    }),
    msg(4, 'whenever', personal.id, {
      sender_handle: 'marcus@example.com',
      sender_name: 'Marcus Okonkwo',
      body: 'Any chance of an intro?',
      ask: 'Asked for an intro to someone on the platform team.',
    }),
    msg(5, 'fyi', personal.id, {
      sender_handle: 'receipts@example.com',
      subject: 'Your order shipped',
      body: 'Nothing needed.',
      ask: 'Nothing asked.',
    }),
  ];
  const tiers = ['asap', 'today', 'today', 'whenever', 'fyi'] as const;
  return {
    commAccounts: [personal, work, imsg],
    commMessages: messages,
    commVerdicts: messages.map((m, i) =>
      makeCommVerdict(m.id, {
        id: uid(561 + i),
        tier: tiers[i] ?? 'today',
        reason: 'Dana is on the priority roster and named a hard deadline today.',
      }),
    ),
    commPeople: [dana, long],
    commHandles: [
      makeCommHandle(dana.id, 'dana@realplay.example'),
      makeCommHandle(dana.id, '+15550100001'),
      makeCommHandle(long.id, 'bartholomew.maximilian.featherstonehaugh@accounts.realplay.example'),
    ],
    commRubrics: [
      makeCommRubric(
        `# What matters\n\n- Anyone on the roster with a deadline is ASAP.\n- Family is Today.\n- ${LONG}\n- ${TOKEN}\n`,
      ),
    ],
    commCorrections: [
      makeCommCorrection({
        sender_name: 'Marcus Okonkwo',
        subject: 'Intro request',
        body_excerpt: 'Any chance of an intro to the platform team? No rush at all.',
        model_tier: 'today',
        chosen_tier: 'whenever',
      }),
      makeCommCorrection({
        sender_handle: `${TOKEN}@example.com`,
        subject: LONG,
        body_excerpt: URL_LONG,
        model_tier: 'fyi',
        chosen_tier: 'asap',
      }),
    ],
    commHealth: [makeCommHealth({ last_run_at: new Date().toISOString() })],
  };
}

export function readerSeed(): SeedState {
  const { publication, posts } = readerFixtureSet();
  const longPub = makeReaderPublication(
    'The Extremely Long-Winded Newsletter About Absolutely Everything Under The Sun',
    {
      handle: `${TOKEN}@substack.com`,
      source: 'owner',
    },
  );
  const now = new Date().toISOString();
  const archived = posts
    .slice(0, 2)
    .map((p, i) => ({
      ...p,
      id: uid(600 + i),
      gmail_message_id: uid(610 + i),
      title: i === 0 ? LONG : TOKEN,
      archived_at: now,
    }));
  const [first] = posts;
  if (!first) throw new Error('the reader fixture set has no posts');
  const longPost = {
    ...first,
    id: uid(620),
    gmail_message_id: uid(621),
    publication_id: longPub.id,
    title: `${LONG} ${TOKEN}`,
    author: longPub.name,
  };
  const items = [
    makeItem(LONG, { id: uid(630), item_type: 'code' }),
    makeItem('Spike: consolidate the cron triggers', { id: uid(631), item_type: 'code' }),
  ];
  return {
    readerPublications: [
      publication,
      longPub,
      makeReaderPublication('Import AI', { enabled: false }),
    ],
    readerPosts: [longPost, ...posts, ...archived],
    commAccounts: [makeCommAccount('Gmail personal', { key: 'gmail-personal' })],
    projects: [makeProject('alfred', { id: P_ALF })],
    epics: [makeEpic('Code module', { id: E1, project_id: P_ALF })],
    items,
    codeItems: items.map((it, i) =>
      makeCodeStory({
        item_id: it.id,
        project_id: P_ALF,
        epic_id: E1,
        ref: `ALF-${String(374 + i)}`,
        ref_number: 374 + i,
        factory_state: i === 0 ? 'ready_for_dev' : 'done',
        spec_path: 'docs/specs/x.html',
        spec_markdown: '<!doctype html><html><body><h1>Spec</h1></body></html>',
      }),
    ),
    projectDocs: [
      makeProjectDoc({
        id: uid(640),
        project_id: P_ALF,
        item_id: uid(630),
        kind: 'spec',
        path: 'docs/specs/ALF-374.html',
        gist: 'It opens a list that fits the screen.',
      }),
      makeProjectDoc({
        id: uid(641),
        project_id: P_ALF,
        item_id: uid(631),
        kind: 'spike',
        path: 'docs/spikes/ALF-375.html',
        summary_state: 'done',
        gist: `Consolidate to one trigger. ${TOKEN}`,
        action_items: [],
      }),
      makeProjectDoc({
        id: uid(642),
        project_id: P_ALF,
        kind: 'spike',
        title: LONG,
        path: 'docs/spikes/loose.html',
      }),
    ],
  };
}

export const LONG_WIKI_PATH = '/wiki/concepts/long-read';

export function wikiSeed(): SeedState {
  const { pages, sync } = wikiWebFixtureSet();
  const longPage = makeWikiPage('wiki/concepts/long-read.md', {
    title: LONG,
    summary: TOKEN,
    tags: ['habits', 'a-really-long-tag-name-that-goes-on-and-on'],
    sources: [`raw/2026/2026-10-01-${TOKEN}/notes.md`],
    links: ['wiki/concepts/spaced-repetition.md'],
    body: `## ${TOKEN}\n\n${LONG}\n\nSee [the source](${URL_LONG}) and ${URL_LONG}\n\n\`\`\`ts\nconst anExtremelyLongVariableName = await fetchEverythingFromEverywhereAllAtOnce({ retries: 10 });\n\`\`\`\n\n| Column one | Column two | Column three | Column four | Column five |\n|---|---|---|---|---|\n| alpha beta gamma | delta epsilon | zeta eta theta | iota kappa | lambda mu |\n\n> A quotation that runs for a while to see how quoting behaves at a narrow width.\n`,
  });
  return { wikiPages: [...pages, longPage], wikiSync: [sync] };
}

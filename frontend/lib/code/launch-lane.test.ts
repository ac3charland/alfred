import {
  LAUNCH_LANES,
  laneOfPrompt,
  refOfPrompt,
  sessionLabel,
  toLaunchLane,
  unwrapPasted,
} from '@/lib/code/launch-lane';
import {
  buildBugUrl,
  buildBypassUrl,
  buildEpicImplementationUrl,
  buildEpicRefinementUrl,
  buildImplementationUrl,
  buildRefinementUrl,
  buildSpikeUrl,
  promptFromLaunchUrl,
} from '@/lib/code/links';
import type { CodeStory, Epic, Project } from '@/lib/types';

const PROJECT: Project = {
  cloud_environment: null,
  color: null,
  description: null,
  exclude_from_pr_ratio: false,
  id: 'p1',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 5,
  created_at: '2025-01-01T00:00:00Z',
};

const STORY: CodeStory = {
  item_id: 'i1',
  project_id: 'p1',
  epic_id: 'e1',
  ref_number: 42,
  ref: 'ALF-42',
  factory_state: 'ready_for_dev',
  lane: 'human',
  spec_path: 'docs/specs/ALF-42.html',
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  implementation_pr_url: null,
  blocked_reason: null,
  blocked_from: null,
  requires_refinement: true,
  code_created_at: '2025-01-01T00:00:00Z',
  code_updated_at: '2025-01-01T00:00:00Z',
  title: 'Verify the GitHub webhook HMAC signature',
  notes: 'Some notes.\n\nYou are refining the ticket ALF-1 — a decoy in the notes.',
  source_url: null,
  item_created_at: '2025-01-01T00:00:00Z',
  project_key: 'ALF',
  project_name: 'Alfred',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  epic_name: 'Communication Firewall',
  epic_ref: 'ALF-1',
  epic_archived_at: null,
  epic_spec_path: 'docs/specs/epics/ALF-1.html',
  created_by_agent: false,
  source_session_id: null,
  priority: 1,
};

const EPIC: Epic = {
  id: 'e1',
  project_id: 'p1',
  name: 'Communication Firewall',
  notes: null,
  ref_number: 12,
  ref: 'ALF-12',
  archived_at: null,
  created_at: '2025-01-01T00:00:00Z',
  spec_path: 'docs/specs/epics/ALF-12.html',
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
};

/** A prompt as Claude Code hands it to hooks and the transcript when it was pasted. */
function pasted(prompt: string, id = '5088'): string {
  return `\n\n<pasted_content id="${id}">\n${prompt}\n</pasted_content id="${id}">\n`;
}

/** Every builder's real prompt, with the lane and ref it must read as. */
const BUILT: readonly (readonly [string, string, string])[] = [
  ['refinement', 'ALF-42', buildRefinementUrl(PROJECT, STORY)],
  ['spike', 'ALF-42', buildSpikeUrl(PROJECT, STORY)],
  ['bug', 'ALF-42', buildBugUrl(PROJECT, STORY)],
  ['implementation', 'ALF-42', buildImplementationUrl(PROJECT, STORY)],
  ['bypass', 'ALF-42', buildBypassUrl(PROJECT, STORY)],
  ['epic-refinement', 'ALF-12', buildEpicRefinementUrl(PROJECT, EPIC)],
  ['epic-implementation', 'ALF-12', buildEpicImplementationUrl(PROJECT, EPIC)],
];

describe('unwrapPasted', () => {
  it('keeps what was pasted, without its tags or the blank lines before it', () => {
    expect(unwrapPasted(pasted('ALF-42: fix it\n\nPlease.'))).toBe('ALF-42: fix it\n\nPlease.\n\n');
  });

  it('keeps typed text around a paste', () => {
    expect(unwrapPasted(`look at this:${pasted('a log line')}thanks`)).toBe(
      'look at this:\n\n\na log line\n\nthanks',
    );
  });

  it('only trims the start of a prompt with no paste tags', () => {
    expect(unwrapPasted('  \nALF-42: <b>bold</b>\n')).toBe('ALF-42: <b>bold</b>\n');
  });
});

describe('refOfPrompt', () => {
  it.each(BUILT)('reads the %s prompt’s ref, sent as is or pasted', (_lane, ref, url) => {
    const prompt = promptFromLaunchUrl(url);
    expect(refOfPrompt(prompt)).toBe(ref);
    expect(refOfPrompt(pasted(prompt))).toBe(ref);
  });

  it.each([
    ['an empty prompt', ''],
    ['a prompt that opens with no ref', 'fix the ALF-42 login page'],
    ['text typed before a pasted prompt', `do this:${pasted('ALF-42: fix it')}`],
  ])('is null for %s', (_name, prompt) => {
    expect(refOfPrompt(prompt)).toBeNull();
  });
});

describe('a pasted prompt', () => {
  it.each(BUILT)('reads as the %s lane', (lane, _ref, url) => {
    expect(laneOfPrompt(pasted(promptFromLaunchUrl(url)))).toBe(lane);
  });

  it('reads with CRLF line endings', () => {
    const prompt = pasted(promptFromLaunchUrl(buildSpikeUrl(PROJECT, STORY))).replaceAll(
      '\n',
      '\r\n',
    );
    expect(laneOfPrompt(prompt)).toBe('spike');
    expect(refOfPrompt(prompt)).toBe('ALF-42');
  });

  it('keeps its ref and lane when its launch notes quote a paste tag', () => {
    const notes = 'The hook saw <pasted_content id="5088"> and </pasted_content id="5088">.';
    const prompt = promptFromLaunchUrl(buildRefinementUrl(PROJECT, { ...STORY, notes }));
    expect(prompt).toContain(notes);
    for (const sent of [prompt, pasted(prompt, '77aa')]) {
      expect(refOfPrompt(sent)).toBe('ALF-42');
      expect(laneOfPrompt(sent)).toBe('refinement');
    }
  });

  it('takes its ref and lane from the first of two pastes', () => {
    const first = promptFromLaunchUrl(buildSpikeUrl(PROJECT, STORY));
    const second = promptFromLaunchUrl(buildEpicRefinementUrl(PROJECT, EPIC));
    const prompt = `${pasted(first, 'aaaa')}${pasted(second, 'bbbb')}`;
    expect(refOfPrompt(prompt)).toBe('ALF-42');
    expect(laneOfPrompt(prompt)).toBe('spike');
  });
});

describe('laneOfPrompt', () => {
  // The guard against prompt-copy drift: every builder's real prompt, decoded from its `q` param.
  it.each([
    ['refinement', buildRefinementUrl(PROJECT, STORY)],
    ['spike', buildSpikeUrl(PROJECT, STORY)],
    ['bug', buildBugUrl(PROJECT, STORY)],
    ['implementation', buildImplementationUrl(PROJECT, STORY)],
    ['bypass', buildBypassUrl(PROJECT, STORY)],
    ['epic-refinement', buildEpicRefinementUrl(PROJECT, EPIC)],
    ['epic-implementation', buildEpicImplementationUrl(PROJECT, EPIC)],
  ])('reads %s from its builder’s prompt', (lane, url) => {
    expect(laneOfPrompt(promptFromLaunchUrl(url))).toBe(lane);
  });

  it('covers every lane', () => {
    const lanes = [
      buildRefinementUrl(PROJECT, STORY),
      buildSpikeUrl(PROJECT, STORY),
      buildBugUrl(PROJECT, STORY),
      buildImplementationUrl(PROJECT, STORY),
      buildBypassUrl(PROJECT, STORY),
      buildEpicRefinementUrl(PROJECT, EPIC),
      buildEpicImplementationUrl(PROJECT, EPIC),
    ].map((url) => laneOfPrompt(promptFromLaunchUrl(url)));
    expect(new Set(lanes)).toEqual(new Set(LAUNCH_LANES));
    expect(lanes).toHaveLength(LAUNCH_LANES.length);
  });

  it('reads a prompt pasted with CRLF line endings', () => {
    const prompt = promptFromLaunchUrl(buildSpikeUrl(PROJECT, STORY)).replaceAll('\n', '\r\n');
    expect(laneOfPrompt(prompt)).toBe('spike');
  });

  it.each([
    ['an empty prompt', ''],
    ['a one-paragraph prompt', 'ALF-42: fix the login page'],
    ['a hand-written prompt', 'ALF-42: fix it\n\nPlease look at the login page.'],
    ['an opening sentence in the first paragraph', 'You are refining the ticket ALF-42.'],
    [
      'an opening sentence past the second paragraph',
      'ALF-42: x\n\nhi\n\nYou are fixing the BUG ALF-42.',
    ],
  ])('is null for %s', (_name, prompt) => {
    expect(laneOfPrompt(prompt)).toBeNull();
  });
});

describe('sessionLabel', () => {
  it.each([
    ['refinement', 'Refinement session'],
    ['spike', 'Spike session'],
    ['bug', 'Bug-fix session'],
    ['implementation', 'Implementation session'],
    ['bypass', 'Skip-refinement session'],
    [null, 'Session'],
  ] as const)('labels %s as %s', (lane, label) => {
    expect(sessionLabel(lane)).toBe(label);
  });
});

describe('toLaunchLane', () => {
  it('keeps a known lane and drops anything else to null', () => {
    expect(toLaunchLane('bypass')).toBe('bypass');
    expect(toLaunchLane('human')).toBeNull();
    expect(toLaunchLane(null)).toBeNull();
    expect(toLaunchLane(undefined)).toBeNull();
  });
});

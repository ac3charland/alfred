import { render, screen } from '@testing-library/react';

import {
  epicOptions,
  folderOptions,
  priorityOptions,
  projectOptions,
} from '@/lib/tasks/label-options';
import type { Epic, Folder, Project } from '@/lib/types';

const WORK: Folder = {
  description: null,
  id: 'folder-1',
  name: 'Work',
  created_at: '2025-01-01T09:00:00Z',
  sort_order: 1,
};
const HOME: Folder = { ...WORK, id: 'folder-2', name: 'Home', sort_order: 2 };

const ALFRED: Project = {
  color: null,
  description: null,
  cloud_environment: null,
  exclude_from_pr_ratio: false,
  id: 'p1',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 0,
  created_at: '2025-01-01T00:00:00Z',
};
const FORSCORE: Project = { ...ALFRED, id: 'p2', name: 'Forscore', key: 'FSC' };

const TRIAGE: Epic = {
  id: 'e1',
  project_id: 'p1',
  name: 'Inbox triage',
  notes: null,
  ref_number: 140,
  ref: 'ALF-140',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
};

describe('folderOptions', () => {
  it('lists the folders in the order given, with no clear entry by default', () => {
    expect(folderOptions([WORK, HOME])).toEqual([
      { value: 'folder-1', label: 'Work' },
      { value: 'folder-2', label: 'Home' },
    ]);
  });

  it('leads with the clear entry when one is named', () => {
    const options = folderOptions([WORK], 'No folder');

    expect(options[0]).toEqual({ value: null, label: 'No folder' });
    expect(options).toHaveLength(2);
  });
});

describe('projectOptions', () => {
  it('carries the name as the label and the key as the hint', () => {
    expect(projectOptions([ALFRED])).toEqual([{ value: 'p1', label: 'Alfred', hint: 'ALF' }]);
  });

  it('keeps the input order and leads with the clear entry when one is named', () => {
    const options = projectOptions([ALFRED, FORSCORE], 'No project');

    expect(options.map((o) => o.value)).toEqual([null, 'p1', 'p2']);
    expect(options[0]?.label).toBe('No project');
  });
});

describe('epicOptions', () => {
  it('carries the name as the label and the ref as the hint', () => {
    expect(epicOptions([TRIAGE])).toEqual([
      { value: 'e1', label: 'Inbox triage', hint: 'ALF-140' },
    ]);
  });

  it('keeps an empty hint for an epic that has no ref yet', () => {
    // An epic created before its first story numbered it: the surfaces draw no second column,
    // but still treat the name as a two-column name (one that truncates).
    expect(epicOptions([{ ...TRIAGE, ref: '' }])[0]?.hint).toBe('');
  });

  it('leads with the clear entry when one is named', () => {
    expect(epicOptions([TRIAGE], 'No epic')[0]).toEqual({ value: null, label: 'No epic' });
  });

  describe('with a selected epic', () => {
    const SECOND: Epic = { ...TRIAGE, id: 'e2', name: 'LLM processing', ref: 'ALF-158' };
    const THIRD: Epic = { ...TRIAGE, id: 'e3', name: 'Habits', ref: 'ALF-200' };

    it('hoists the selected epic to the top, keeping the rest in order', () => {
      const options = epicOptions([TRIAGE, SECOND, THIRD], undefined, 'e2');

      expect(options.map((o) => o.value)).toEqual(['e2', 'e1', 'e3']);
    });

    it('puts the selected epic above the clear entry', () => {
      const options = epicOptions([TRIAGE, SECOND], 'No epic', 'e2');

      expect(options.map((o) => o.value)).toEqual(['e2', null, 'e1']);
    });

    it('leaves the order alone when nothing is selected', () => {
      expect(epicOptions([TRIAGE, SECOND], 'No epic', null).map((o) => o.value)).toEqual([
        null,
        'e1',
        'e2',
      ]);
    });

    it('leaves the order alone when the selected epic is not in the list', () => {
      // An archived hint is filtered out of the list upstream; there is nothing to hoist.
      expect(epicOptions([TRIAGE, SECOND], 'No epic', 'gone').map((o) => o.value)).toEqual([
        null,
        'e1',
        'e2',
      ]);
    });
  });
});

describe('priorityOptions', () => {
  it('leads with the clear entry, then the levels from high to low, each with its glyph', () => {
    const options = priorityOptions();
    render(
      <>
        {options.map((option) => (
          <p key={option.value ?? 'none'}>{option.label}</p>
        ))}
      </>,
    );

    expect(options.map((option) => option.value)).toEqual([null, 'high', 'medium', 'low']);
    expect(screen.getByText('No priority')).toBeInTheDocument();
    expect(screen.getByText('High').querySelector('svg')).not.toBeNull();
  });
});

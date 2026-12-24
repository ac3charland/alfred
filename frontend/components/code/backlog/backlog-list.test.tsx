import { screen } from '@testing-library/react';
import * as React from 'react';

import { renderWithProviders } from '@/lib/test-utils';
import type { CodeStory } from '@/lib/types';

import { BacklogList } from './backlog-list';

jest.mock('@/lib/api-client');

function makeStory(id: string, priority: number, projectId: string): CodeStory {
  return {
    item_id: id,
    project_id: projectId,
    epic_id: 'e1',
    ref_number: 1,
    ref: `ALF-${id}`,
    factory_state: 'in_development',
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    code_created_at: '2025-01-01T00:00:00Z',
    code_updated_at: '2025-01-01T00:00:00Z',
    title: `Story ${id}`,
    notes: null,
    source_url: null,
    item_created_at: '2025-01-01T00:00:00Z',
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: 'Refinement',
    epic_ref: 'ALF-3',
    epic_archived_at: null,
    epic_spec_path: null,
    priority,
  };
}

// ALF-250: the jumps act on the whole Backlog / the whole project, so what a filtered list
// happens to show must not decide whether they are offered.
describe('BacklogList jump buttons on a filtered list', () => {
  const above = makeStory('a', 1, 'p1');
  const elsewhere = makeStory('x', 2, 'p2');
  const shown = makeStory('c', 3, 'p1');
  const below = makeStory('d', 4, 'p1');
  const last = makeStory('y', 5, 'p2');

  it('offers every jump that would move the one story shown', () => {
    renderWithProviders(<BacklogList stories={[shown]} emptyMessage="none" />, {
      stories: [above, elsewhere, shown, below, last],
    });

    for (const name of [
      'Move ALF-c to top of list',
      'Move ALF-c to bottom of list',
      'Move ALF-c to top of project',
      'Move ALF-c to bottom of project',
    ]) {
      expect(screen.getByRole('button', { name })).toBeEnabled();
    }
    // The chevron swap is the one control that does act on the visible neighbours.
    expect(screen.getByRole('button', { name: 'Move ALF-c up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move ALF-c down' })).toBeDisabled();
  });
});

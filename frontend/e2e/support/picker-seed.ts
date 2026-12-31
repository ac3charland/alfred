/**
 * A project with more epics than any phone screen or short window can show at once, for the
 * picker specs: a list that doesn't overflow proves nothing about reaching its end.
 */
import { type SeedState, makeEpic, makeFolder, makeItem, makeProject } from './constants';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const PICKER_PROJECT = uid(10);
export const PICKER_FOLDER = uid(1);

/** The epic whose name has to wrap on a phone. */
export const WRAPPING_EPIC =
  'Agent orchestration: refinement through merge, and everything that happens in between';
/** A name with no space to break at, long enough to need more than one line. */
export const UNBROKEN_EPIC = 'supercalifragilisticexpialidocious_configuration_override_flag_v2';
/** The epic at the foot of the list. */
export const LAST_EPIC = 'Cost ledger';

const EPIC_NAMES = [
  'Inbox triage and dispatch',
  WRAPPING_EPIC,
  UNBROKEN_EPIC,
  'Comms triage',
  'Habit tracking',
  'Reader',
  'Mobile polish pass',
  'Wiki',
  'Weekly planning',
  'Code dashboard',
  'Search',
  'Notifications',
  'Design system',
  'Mac daemon',
  'Research',
  'Instapaper',
  'Due times',
  'Recurrence',
  'Capture',
  LAST_EPIC,
];

export const EPIC_ROW = 'Make inbox epic selection more mobile-friendly';
export const TASK_ROW = 'Book the dentist';

export function pickerSeed(): SeedState {
  return {
    folders: [makeFolder('Household', { id: PICKER_FOLDER })],
    projects: [makeProject('Alfred', { id: PICKER_PROJECT, key: 'ALF', ref_seq: 40 })],
    epics: EPIC_NAMES.map((name, index) =>
      makeEpic(name, {
        id: uid(100 + index),
        project_id: PICKER_PROJECT,
        ref_number: index + 1,
      }),
    ),
    items: [
      makeItem(EPIC_ROW, { item_type: 'code', intended_project_id: PICKER_PROJECT }),
      makeItem(TASK_ROW, { item_type: 'task' }),
    ],
  };
}

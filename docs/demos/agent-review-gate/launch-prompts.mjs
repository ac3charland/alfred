// Prints how each launch prompt tells its session to open the PR and to finish, straight from the
// real link builders.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const links = await import(resolve(here, '../../../frontend/lib/code/links.ts'));

const project = { repo_owner: 'ac3charland', repo_name: 'alfred', cloud_environment: null };
const story = {
  ref: 'ALF-301',
  title: 'Snooze from the card menu',
  notes: null,
  epic_spec_path: null,
  spec_path: 'docs/specs/ALF-301.html',
};
const promptOf = (url) => new URL(url).searchParams.get('q');

const implementation = promptOf(links.buildImplementationUrl(project, story));
const start = implementation.indexOf('When done, open a pull request');
const end = implementation.indexOf('Before opening the PR, confirm');
console.log(`=== implementation: opening the PR ===\n${implementation.slice(start, end)}`);
console.log(
  `=== implementation: the review step's last words ===\n${/Last, mark the PR ready.*/.exec(implementation)[0]}\n`,
);

const epic = { ref: 'ALF-12', name: 'Capture', notes: null, spec_path: null };
const prompts = {
  implementation,
  'skip-refinement': promptOf(links.buildBypassUrl(project, story)),
  bug: promptOf(links.buildBugUrl(project, story)),
  refinement: promptOf(links.buildRefinementUrl(project, story)),
  spike: promptOf(links.buildSpikeUrl(project, story)),
  'epic refinement': promptOf(links.buildEpicRefinementUrl(project, epic)),
  'epic implementation': promptOf(links.buildEpicImplementationUrl(project, epic)),
};
console.log('=== every lane ===');
for (const [lane, prompt] of Object.entries(prompts)) {
  const draft = prompt.includes('as a DRAFT') ? 'opens a draft' : 'no draft';
  const ready = prompt.includes('Last, mark the PR ready') ? 'marks it ready last' : '-';
  console.log(`${lane.padEnd(20)} ${draft.padEnd(14)} ${ready}`);
}

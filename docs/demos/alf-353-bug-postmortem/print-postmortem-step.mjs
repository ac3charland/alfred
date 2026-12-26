// Builds the bug launch prompt from the REAL link builder and prints it end to end, then shows
// that the implementation and skip-refinement lanes carry no postmortem step.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const links = await import(resolve(here, '../../../frontend/lib/code/links.ts'));

const project = { repo_owner: 'ac3charland', repo_name: 'alfred' };
const story = {
  ref: 'ALF-42',
  title: 'Bug: the capture box keeps its draft after submit',
  notes: 'Only on mobile Safari.',
  epic_spec_path: null,
  spec_path: null,
};

const promptOf = (url) => new URL(url).searchParams.get('q') ?? '';
const hasPostmortem = (prompt) => /POSTMORTEM/.test(prompt);

console.log('=== the bug launch prompt, end to end ===');
console.log(promptOf(links.buildBugUrl(project, story)));
console.log('');
console.log('=== which code lanes carry a postmortem step ===');
const lanes = [
  ['buildBugUrl', links.buildBugUrl(project, story)],
  [
    'buildImplementationUrl',
    links.buildImplementationUrl(project, {
      ...story,
      title: 'A feature',
      spec_path: 'docs/specs/ALF-42.html',
    }),
  ],
  ['buildBypassUrl', links.buildBypassUrl(project, { ...story, title: 'A feature' })],
];
for (const [name, url] of lanes) {
  console.log(`${name}: ${hasPostmortem(promptOf(url)) ? 'yes' : 'no'}`);
}

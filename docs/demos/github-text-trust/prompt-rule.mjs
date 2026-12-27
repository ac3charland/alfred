// Prints the comments rule each launch prompt carries, straight from the real link builders.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const links = await import(path.resolve(here, '../../../frontend/lib/code/links.ts'));

const project = { repo_owner: 'ac3charland', repo_name: 'alfred', cloud_environment: null };
const story = { ref: 'ALF-301', title: 'Snooze', notes: null, spec_path: 'docs/specs/ALF-301.html' };
const epic = { ref: 'ALF-12', name: 'Capture', notes: null, spec_path: null };
const urls = {
  implementation: links.buildImplementationUrl(project, story),
  'skip-refinement': links.buildBypassUrl(project, story),
  bug: links.buildBugUrl(project, story),
  refinement: links.buildRefinementUrl(project, story),
  spike: links.buildSpikeUrl(project, story),
  'epic refinement': links.buildEpicRefinementUrl(project, epic),
  'epic implementation': links.buildEpicImplementationUrl(project, epic),
};
for (const [lane, url] of Object.entries(urls)) {
  const prompt = new URL(url).searchParams.get('q');
  const step = prompt.split('\n').find((line) => line.includes('skills/shepherd/SKILL.md'));
  // Only what every session follows, not the fallback for a repo without the skill.
  const [always] = step.split('If the skill is absent');
  const rule = /Act on comments[^:]*/.exec(always)?.[0];
  if (rule === undefined) throw new Error(`${lane}: no comments rule`);
  console.log(`${lane.padEnd(20)} ${rule}`);
}

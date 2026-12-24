// Builds all seven launch prompts with the real link builders and prints the shepherd step.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const links = await import(resolve(here, '../../../frontend/lib/code/links.ts'));

const project = { repo_owner: 'ac3charland', repo_name: 'alfred', cloud_environment: null };
const story = {
  ref: 'ALF-42',
  title: 'Example',
  notes: null,
  epic_spec_path: null,
  spec_path: 'docs/specs/ALF-42.html',
};
const epic = { ref: 'ALF-12', name: 'Example epic', notes: null, spec_path: null };

const urls = {
  buildRefinementUrl: links.buildRefinementUrl(project, story),
  buildSpikeUrl: links.buildSpikeUrl(project, story),
  buildBugUrl: links.buildBugUrl(project, story),
  buildImplementationUrl: links.buildImplementationUrl(project, story),
  buildBypassUrl: links.buildBypassUrl(project, story),
  buildEpicRefinementUrl: links.buildEpicRefinementUrl(project, epic),
  buildEpicImplementationUrl: links.buildEpicImplementationUrl(project, epic),
};

const steps = new Set();
for (const [name, url] of Object.entries(urls)) {
  const prompt = links.promptFromLaunchUrl(url);
  const step = prompt.split('\n').find((line) => line.includes('skills/shepherd/SKILL.md'));
  steps.add(step);
  const old = /proactively schedule a check-in/i.test(prompt);
  console.log(`${name}: shepherd step ${step ? 'yes' : 'NO'}, old no-poll paragraph ${old ? 'YES' : 'no'}`);
}
console.log(`\n${steps.size} distinct step:\n\n${[...steps].join('\n')}`);

// Runs the merge-conflicts job's real CLI against real git repos and a local stand-in for GitHub's
// API, after a push to main, and prints what it logged and what each branch then holds.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CLI = path.resolve('tools/conflict-check/src/cli.ts');
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(GIT_|GITHUB_|NODE_USE_ENV_PROXY)/.test(name)),
);
const root = mkdtempSync(path.join(tmpdir(), 'updates-demo-'));
const origin = path.join(root, 'origin.git');
const session = path.join(root, 'session');
const runner = path.join(root, 'runner');
const gitIn = (cwd) => (...args) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const git = gitIn(session);
const commit = (file, text, message) => {
  writeFileSync(path.join(session, file), text);
  git('add', '.');
  git('commit', '-qm', message);
};
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env });
execFileSync('git', ['clone', '-q', origin, session], { env, stdio: 'ignore' });
git('checkout', '-qB', 'main');
for (const [key, value] of [['user.name', 'session'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']])
  git('config', key, value);
commit('shared.txt', 'hello\n', 'start');
git('push', '-q', 'origin', 'main');

const pulls = [];
/** Push a PR's branch, and the ref GitHub keeps for it. */
function open(number, branch, { auto = true, fork = false, file = `${branch}.txt` } = {}) {
  git('checkout', '-qB', branch, 'main');
  commit(file, `from ${branch}\n`, `${branch}: work`);
  if (!fork) git('push', '-q', 'origin', branch);
  git('push', '-q', 'origin', `HEAD:refs/pull/${number}/head`);
  git('checkout', '-q', 'main');
  pulls.push({ number, head: { ref: branch, repo: { full_name: fork ? 'x/r' : 'o/r' } }, auto_merge: auto ? {} : null });
}

let race;
const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const sha = /commits\/(\w+)\/check-runs/.exec(request.url)?.[1];
  if (sha !== undefined && sha === race) {
    // The job has read this branch and not yet updated it.
    race = undefined;
    git('checkout', '-q', 'race');
    commit('race.txt', 'more work\n', 'race: pushed meanwhile');
    git('push', '-q', 'origin', 'race');
    git('checkout', '-q', 'main');
  }
  const answer = request.method === 'POST' ? { id: 1 } : sha ? { check_runs: [] } : pulls;
  response.setHeader('content-type', 'application/json').end(JSON.stringify(answer));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

async function job(label, canUpdate) {
  rmSync(runner, { recursive: true, force: true });
  execFileSync('git', ['clone', '-q', origin, runner], { env, stdio: 'ignore' });
  const child = spawn(process.execPath, [CLI], {
    cwd: runner,
    env: {
      ...env, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: 'o/r',
      BASE_BRANCH: 'main', GITHUB_TOKEN: 'unused', CAN_UPDATE: String(canUpdate),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  const code = await new Promise((resolve) => child.on('close', resolve));
  console.log(`\n${label} (exit ${code})`);
  // Git's own refusal carries a temp path and advice; its first two lines say why.
  for (const line of output.trimEnd().split('\n'))
    if (!/^(hint:|error:|To )/.test(line)) console.log(`  ${line.replaceAll(root, '…').replaceAll(/\b[\da-f]{40}\b/g, '<the merge commit>')}`);
  const bare = gitIn(origin);
  for (const { head } of pulls.filter(({ head: { repo } }) => repo.full_name === 'o/r'))
    console.log(`  ${head.ref} now: ${bare('log', '--first-parent', '--format=%s', `main..${head.ref}`).split('\n').join(' ← ')}`);
}

open(1, 'waiting');
open(2, 'no-auto-merge', { auto: false });
open(3, 'forked', { fork: true });
open(4, 'clashing', { file: 'shared.txt' });
open(5, 'race');
commit('shared.txt', 'hello from main\n', 'main moves');
git('push', '-q', 'origin', 'main');
open(6, 'up-to-date');

await job('main moved, and BRANCH_UPDATE_KEY is not set', false);
race = git('rev-parse', 'race');
await job('The same with the key', true);

server.close();
rmSync(root, { recursive: true, force: true });

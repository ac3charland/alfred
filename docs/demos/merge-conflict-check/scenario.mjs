// Runs the real CLI against real git repos and a local stand-in for GitHub's API, one run per
// push, and prints what each run did and which check runs it posted.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CLI = path.resolve('tools/conflict-check/src/cli.ts');
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(GIT_|GITHUB_|NODE_USE_ENV_PROXY)/.test(name)),
);
const root = mkdtempSync(path.join(tmpdir(), 'conflict-demo-'));
const origin = path.join(root, 'origin.git');
const work = path.join(root, 'work');
const git = (...args) =>
  execFileSync('git', args, { cwd: work, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const commit = (file, text) => {
  writeFileSync(path.join(work, file), text);
  git('add', '.');
  git('commit', '-qm', `edit ${file}`);
};

execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env });
execFileSync('git', ['clone', '-q', origin, work], { env, stdio: 'ignore' });
git('checkout', '-qB', 'main');
for (const [key, value] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']])
  git('config', key, value);
commit('greeting.txt', 'hello\n');
git('push', '-q', 'origin', 'main');

const pulls = [];
function openPull(number, file, text) {
  git('checkout', '-qB', `pr-${number}`, 'main');
  pushPull(number, file, text);
}
function pushPull(number, file, text) {
  commit(file, text);
  git('push', '-qf', 'origin', `HEAD:refs/pull/${number}/head`);
  const pull = pulls.find((p) => p.number === number) ?? pulls[pulls.push({ number }) - 1];
  pull.head = { sha: git('rev-parse', 'HEAD') };
  git('checkout', '-q', 'main');
}

const checks = [];
const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  let answer = pulls;
  const sha = /commits\/(\w+)\/check-runs/.exec(request.url)?.[1];
  if (sha) answer = { check_runs: checks.filter((check) => check.head_sha === sha) };
  if (request.method === 'POST') {
    answer = { id: checks.length + 1, ...JSON.parse(body) };
    checks.push(answer);
    const { number } = pulls.find((pull) => pull.head.sha === answer.head_sha);
    console.log(`  POST ${answer.name} = ${answer.conclusion} on #${number}: ${answer.output.title}`);
    console.log(answer.output.summary.replaceAll(/^/gm, '    | '));
  }
  response.setHeader('content-type', 'application/json').end(JSON.stringify(answer));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

async function runAfter(what, pullNumber = '') {
  console.log(`\n== ${what}`);
  // `npm run -w` starts the tool in its own folder, not at the repo root.
  const cwd = path.join(work, 'tools', 'conflict-check');
  mkdirSync(cwd, { recursive: true });
  const child = spawn(process.execPath, [CLI], {
    cwd,
    env: {
      ...env,
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
      GITHUB_REPOSITORY: 'o/r',
      BASE_BRANCH: 'main',
      PR_NUMBER: pullNumber,
      GITHUB_TOKEN: 'unused',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  const code = await new Promise((resolve) => child.on('close', resolve));
  console.log(output.trimEnd().replaceAll(/^/gm, '  log: '));
  console.log(`  exit ${code}`);
}

openPull(1, 'greeting.txt', 'hello from PR 1\n');
openPull(2, 'notes.txt', 'PR 2 touches something else\n');

commit('readme.txt', 'unrelated\n');
await runAfter('main gets an unrelated merge');
commit('greeting.txt', 'hello from someone else\n');
await runAfter('main gets a merge that clashes with #1');
commit('readme.txt', 'unrelated again\n');
await runAfter('main moves again while #1 is still in conflict');
git('checkout', '-qB', 'pr-1', 'main');
commit('greeting.txt', 'hello from PR 1 and someone else\n');
git('checkout', '-q', 'main');
commit('greeting.txt', 'hello from a third person\n');
git('checkout', '-q', 'pr-1');
pushPull(1, 'more.txt', 'PR 1 again\n');
await runAfter('#1 pushes a fix, but main had already moved past it', '1');
git('checkout', '-qB', 'pr-1', 'main');
pushPull(1, 'greeting.txt', 'hello from all three\n');
await runAfter('#1 pushes an up-to-date fix', '1');

server.close();
rmSync(root, { recursive: true, force: true });

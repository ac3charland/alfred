// Run the real Merge conflicts tool after a migration lands, against a scratch origin and a local
// stand-in for GitHub's API, and print the check it would post on each open pull request.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const tmp = mkdtempSync(path.join(os.tmpdir(), 'flagging-'));
const origin = path.join(tmp, 'origin.git');
const work = path.join(tmp, 'work');

function git(cwd, ...args) {
  const identity = ['-c', 'user.name=demo', '-c', 'user.email=demo@example.com'];
  const result = spawnSync('git', [...identity, '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

const file = (name) => path.join(work, 'database/migrations', name);
function addMigration(name) {
  writeFileSync(file(name), `-- ${name}\n`);
  writeFileSync(file('LATEST'), `${name}\n`);
}
function commit(message) {
  git(work, 'add', '-A');
  git(work, 'commit', '-qm', message);
}

git(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
git(tmp, 'init', '-q', '-b', 'main', work);
git(work, 'remote', 'add', 'origin', origin);
// The real migrations up to this one, so both sides of the scenario stay green after later ones land.
const seeded = '0065_repair_pasted_session_refs.sql';
const real = path.join(root, 'database/migrations');
mkdirSync(path.join(work, 'database/migrations'), { recursive: true });
for (const name of readdirSync(real)) {
  if (name.endsWith('.sql') && name <= seeded) cpSync(path.join(real, name), file(name));
}
writeFileSync(file('LATEST'), `${seeded}\n`);
commit('seed');

// Two open pull requests: #2 adds a migration, #3 only docs.
git(work, 'checkout', '-qb', 'goals', 'main');
addMigration('0066_reading_goals.sql');
commit('goals');
git(work, 'push', '-q', 'origin', 'goals:refs/pull/2/head');
git(work, 'checkout', '-qb', 'docs', 'main');
writeFileSync(path.join(work, 'README.md'), 'docs\n');
commit('docs');
git(work, 'push', '-q', 'origin', 'docs:refs/pull/3/head');

// Another migration merges first.
git(work, 'checkout', '-q', 'main');
addMigration('0066_digest_window.sql');
commit('digest');

const api = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    if (request.method === 'POST') {
      const check = JSON.parse(body);
      console.log(`\nPOST check-runs  ${check.name}: ${check.conclusion}: ${check.output.title}`);
      console.log(check.output.summary);
    }
    const found = request.url.includes('/pulls?') ? [{ number: 2 }, { number: 3 }] : {};
    response.end(JSON.stringify(request.url.includes('check-runs?') ? { check_runs: [] } : found));
  });
});

api.listen(0, '127.0.0.1', () => {
  const tool = spawn(process.execPath, [path.join(root, 'tools/conflict-check/src/cli.ts')], {
    cwd: work,
    stdio: 'inherit',
    env: {
      ...process.env,
      BASE_BRANCH: 'main',
      GITHUB_API_URL: `http://127.0.0.1:${api.address().port}`,
      GITHUB_REPOSITORY: 'demo/demo',
      GITHUB_TOKEN: 'none',
    },
  });
  tool.on('close', (status) => {
    console.log(`exit ${status}`);
    api.close();
    rmSync(tmp, { recursive: true, force: true });
  });
});

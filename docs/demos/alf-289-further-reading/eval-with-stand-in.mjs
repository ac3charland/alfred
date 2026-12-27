#!/usr/bin/env node
/**
 * `npm run eval:reader -w workers -- --fixtures` against a stand-in model, to show both halves of
 * further reading on the roundup fixture: what the summariser is handed, and what it stores when
 * the model answers with link numbers. The eval script runs unmodified — the Anthropic SDK's own
 * `ANTHROPIC_BASE_URL` points it at this process.
 *
 * The stand-in answers the roundup with two real numbers, one repeated, and one the post never
 * had (99), so the output shows what normalisation keeps. No real model judges anything here.
 *
 *   node docs/demos/alf-289-further-reading/eval-with-stand-in.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let roundupInput = '';

const PICKS = [
  { link: 4, title: 'An interview with a harbour pilot', note: 'The judgement calls no sensor makes.' },
  { link: 99, title: 'A link the post never had', note: 'Invented.' },
  { link: 2, title: 'Why dredging schedules are a commons', note: 'The argument the issue leads on.' },
  { link: 2, title: 'The same essay again', note: 'A repeat.' },
];

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const user = JSON.parse(raw).messages[0].content;
    const roundup = user.includes('Title: Tidewater Links #41');
    if (roundup) roundupInput = user.slice(user.indexOf('--- post text ---'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'msg_demo',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5',
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 900, output_tokens: 300 },
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              headline: 'Stand-in headline.',
              gist: 'Stand-in gist.',
              overview: {
                novel_ideas: [],
                evidence: [],
                argument: 'Stand-in argument.',
                who_should_read: 'Stand-in reader.',
                further_reading: roundup ? PICKS : [],
              },
            }),
          },
        ],
      }),
    );
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

// Async, not spawnSync: the stand-in answers from this same process's event loop.
const output = await new Promise((resolve) => {
  const child = spawn('npm', ['run', '--silent', 'eval:reader', '-w', 'workers', '--', '--fixtures'], {
    cwd: ROOT,
    env: {
      ...process.env,
      ANTHROPIC_API_KEY: 'stand-in',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(server.address().port)}`,
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.on('close', () => resolve(out));
});
server.close();

console.log('=== what the model is handed for the roundup ===\n');
console.log(roundupInput);
console.log('\n=== the picks the stand-in answered with ===\n');
for (const pick of PICKS) console.log(`  link ${String(pick.link)}  ${pick.title}`);
console.log('\n=== what the summariser stores ===\n');
const section = output.slice(output.indexOf('\nroundup\n'));
console.log(
  section.slice(section.indexOf('  further reading'), section.indexOf('  usage')).trimEnd(),
);

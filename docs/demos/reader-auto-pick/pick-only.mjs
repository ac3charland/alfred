/**
 * `npm run eval:reader -w workers -- --fixtures --pick-only`, unmodified, against a stand-in model
 * on this process (the Anthropic SDK honours `ANTHROPIC_BASE_URL`). The answers are canned; what
 * this shows is the report's shape and that a run makes one pick per post and no summary call.
 *
 * Run from the repo root: `node docs/demos/reader-auto-pick/pick-only.mjs`
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const calls = { pick: 0, summary: 0 };
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const body = JSON.parse(raw);
    const isPick = 'kind' in body.output_config.format.schema.properties;
    calls[isPick ? 'pick' : 'summary'] += 1;
    const kind = raw.includes('Gridwork 212') ? 'roundup' : 'essay';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'msg_demo', type: 'message', role: 'assistant', model: body.model,
        stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 900, output_tokens: 10 },
        content: [{ type: 'text', text: JSON.stringify({ kind }) }],
      }),
    );
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const child = spawn(
  'npm',
  ['run', '--silent', 'eval:reader', '-w', 'workers', '--', '--fixtures', '--pick-only'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      ANTHROPIC_API_KEY: 'stand-in',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`,
    },
  },
);
await new Promise((resolve) => child.on('close', resolve));
server.close();
console.log(`\ncalls received: ${calls.pick} picks, ${calls.summary} summaries`);

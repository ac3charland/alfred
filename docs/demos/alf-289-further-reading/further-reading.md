---
branch: alf-382/replay-289-sonnet-medium
---

# Further reading: the linked pieces worth opening, checkable and sendable

*2026-12-27T19:29:30.235Z*

A summarised post's overview now ends with a Further reading checklist. The model picks links **by number**, so every stored URL is one the post contains. First, what it is given: the numbered links of the roundup fixture. The subscribe wrapper, byline, app link, the post's own address and the image-only link are gone, and the twice-linked paper has one number.

```bash
npm run --silent eval:reader -w workers -- --fixtures --dry-run | sed -n '/^roundup$/,$p'
```

```output
roundup
  publication    Oda Ferrante from Import Notes
  title          Import Notes 412: three new evals, and a robot that folds
  author         Oda Ferrante from Import Notes
  canonical URL  https://open.substack.com/pub/importnotes/p/issue-412
  word count     83
  html_extracted true
  links          5
    [1] https://substack.com/redirect/11111111-aaaa-4bbb-8ccc-000000000001
    [2] https://substack.com/redirect/22222222-aaaa-4bbb-8ccc-000000000002
    [3] https://substack.com/redirect/33333333-aaaa-4bbb-8ccc-000000000003
    [4] https://substack.com/redirect/44444444-aaaa-4bbb-8ccc-000000000004
    [5] https://substack.com/redirect/55555555-aaaa-4bbb-8ccc-000000000005
```

And what comes back out of the real summariser path, with the model **stubbed** by a local server (no key, no bill): it picks numbers 9, 3 and 1. Stored: URLs from the post, in the order the post links them, and nothing for 9.

```bash
node --input-type=module <<'JS'
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
const picks = [
  { link: 9, title: 'A number the post never had', note: 'Dropped.' },
  { link: 3, title: 'FoldBench v2 release notes', note: 'The eval itself.' },
  { link: 1, title: 'The sim-to-real gap', note: 'The paper behind the lead item.' },
];
const overview = { novel_ideas: [], evidence: [], argument: 'Stub.', who_should_read: 'Stub.', further_reading: picks };
const text = JSON.stringify({ headline: 'Stub', gist: 'Stub.', overview });
const server = createServer((request, response) => {
  request.resume();
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] }));
});
server.listen(0, () => {
  const run = spawn('npm', ['run', '--silent', 'eval:reader', '-w', 'workers', '--', '--fixtures'], {
    env: { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: 'stub' },
  });
  let out = '';
  run.stdout.on('data', (chunk) => (out += chunk));
  run.on('close', () => {
    const block = out.slice(out.lastIndexOf('\nroundup\n'));
    console.log(block.slice(block.indexOf('  further reading'), block.indexOf('  usage')).trimEnd());
    server.close();
  });
});
JS
```

```output
  further reading
    - The sim-to-real gap — The paper behind the lead item.
      https://substack.com/redirect/11111111-aaaa-4bbb-8ccc-000000000001
    - FoldBench v2 release notes — The eval itself.
      https://substack.com/redirect/33333333-aaaa-4bbb-8ccc-000000000003
```

Picking. Each item has its own open link, and the bar has two sends.

![](further-reading-image-1.png)

After sends. In Reader in the module green, In Instapaper muted; neither can be ticked again.

![](further-reading-image-2.png)

One send failed. What landed is marked, the failed item stays ticked, and the toast says so.

![](further-reading-image-3.png)

No Instapaper credentials: a plain list of links.

![](further-reading-image-4.png)

Not shown here: the model's judgment of which links qualify. No test can judge it; run the eval over three real posts after this ships (an essay built on another writer's piece, a roundup, one with only passing citations).

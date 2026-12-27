import { readFileSync } from 'node:fs';
import path from 'node:path';

import * as commsScheduled from './comms/scheduled';
import { spyOnFetch } from './fetch-stub';
import { hmacSha256Hex } from './hmac';
import worker, {
  type Env,
  NOTIFY_CRON,
  POLL_CRON,
  READER_CRON,
  RETENTION_CRON,
  TICK_CRON,
} from './index';
import * as notifyTick from './notify/tick';
import * as pricingRefresh from './pricing/refresh';
import * as readerScheduled from './reader/scheduled';
import * as toInbox from './to-inbox/leg';
import * as wikiSync from './wiki/sync';

const env = {
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
  GITHUB_TOKEN: 'pat-123',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  ANTHROPIC_API_KEY: 'sk-ant-test',
  CLASSIFIER_MODEL: 'claude-haiku-4-5',
  CLASSIFIER_TIMEZONE: 'America/Chicago',
  WIKI_REPO: 'ac3charland/knowledge',
  READER_MODEL: 'claude-sonnet-5',
  READER_DAILY_CAP: '30',
} satisfies Env;

type FetchArgs = Parameters<typeof worker.fetch>;

/** HMAC-SHA256 hex of `body` under `secret`, as GitHub's `X-Hub-Signature-256` value. */
async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const hex = [...new Uint8Array(signature)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `sha256=${hex}`;
}

/** Base64-encode UTF-8 text with Web-standard primitives (no Node Buffer in the Workers runtime). */
function toBase64Utf8(text: string): string {
  const binary = [...new TextEncoder().encode(text)]
    .map((byte) => String.fromCodePoint(byte))
    .join('');
  return btoa(binary);
}

/** Invoke the Worker, collecting any waitUntil background work so tests can await it. */
async function invoke(
  request: Request,
  envOverride: Env = env,
): Promise<{ response: Response; background: Promise<unknown> }> {
  const tasks: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => {
      tasks.push(promise);
    },
  } as unknown as FetchArgs[2];

  const response = await worker.fetch(request, envOverride, ctx);
  return { response, background: Promise.all(tasks) };
}

/** Build a signed `pull_request` webhook request. */
async function webhookRequest(
  payload: unknown,
  options: { event?: string; secret?: string } = {},
): Promise<Request> {
  const body = JSON.stringify(payload);
  const secret = options.secret ?? env.GITHUB_WEBHOOK_SECRET;
  const signature = await sign(secret, body);
  return new Request('https://worker.dev/github/webhook', {
    method: 'POST',
    headers: {
      'X-Hub-Signature-256': signature,
      'X-GitHub-Event': options.event ?? 'pull_request',
      'Content-Type': 'application/json',
    },
    body,
  });
}

/** GitHub's own `null`, which `unicorn/no-null` lets no literal spell. */
const WIRE_NULL = JSON.parse('null') as null;

function prPayload(overrides: {
  action?: string;
  body?: string;
  merged?: boolean;
  draft?: boolean;
  mergeSha?: string;
  fullName?: string;
  /** The repo the PR's branch lives in; `null` once a fork is deleted. Unset, the repo itself. */
  headRepo?: string | null;
}): unknown {
  const fullName = overrides.fullName ?? 'ac3charland/alfred';
  const headRepo = overrides.headRepo === undefined ? fullName : overrides.headRepo;
  return {
    action: overrides.action ?? 'opened',
    pull_request: {
      body: overrides.body ?? '',
      html_url: 'https://github.com/ac3charland/alfred/pull/5',
      merged: overrides.merged ?? false,
      // Left off entirely unless a test sets it, like a payload that has no such field.
      ...(overrides.draft === undefined ? {} : { draft: overrides.draft }),
      merge_commit_sha: overrides.mergeSha ?? undefined,
      head: { repo: headRepo === null ? WIRE_NULL : { full_name: headRepo } },
    },
    repository: { full_name: fullName },
  };
}

/** A signed `push` delivery for `ref` on `fullName`. */
function pushRequest(
  overrides: { ref?: string; fullName?: string; secret?: string } = {},
): Promise<Request> {
  return webhookRequest(
    {
      ref: overrides.ref ?? 'refs/heads/main',
      after: 'c'.repeat(40),
      repository: { full_name: overrides.fullName ?? env.WIKI_REPO },
    },
    { event: 'push', ...(overrides.secret === undefined ? {} : { secret: overrides.secret }) },
  );
}

/** A console stand-in with a body, since an empty arrow function is a lint error. */
function discard(): void {
  return undefined;
}

const alfredBlock = (lines: string[]): string => ['```alfred', ...lines, '```'].join('\n');

/**
 * Mock `fetch` routing GitHub Contents requests and Supabase PATCHes separately. `matchedRefs`
 * lists the refs Supabase reports as updated (rows returned); any other ref reports zero rows.
 */
function mockRoutedFetch(
  options: { githubStatus?: number; matchedRefs?: string[] } = {},
): jest.SpyInstance {
  const markdown = '# Spec\n\nbody';
  const contentsBody = JSON.stringify({
    content: btoa(markdown),
    encoding: 'base64',
    sha: 'blobsha',
  });
  return spyOnFetch().mockImplementation((input) => {
    const url = input as string;
    if (url.startsWith('https://api.github.com/')) {
      return Promise.resolve(new Response(contentsBody, { status: options.githubStatus ?? 200 }));
    }
    const ref = /ref=eq\.([^&]+)/.exec(url)?.[1] ?? '';
    const matched = options.matchedRefs ?? [ref];
    const rows = matched.includes(ref) ? [{ ref }] : [];
    return Promise.resolve(Response.json(rows, { status: 200 }));
  });
}

/** The GitHub Contents API URLs the Worker fetched (the spec-snapshot calls). */
function githubCalls(spy: jest.SpyInstance): string[] {
  return spy.mock.calls
    .map(([input]) => input as string)
    .filter((url) => url.startsWith('https://api.github.com/'));
}

/** The `GET /` health line under `env` with `vars` laid over it. */
async function healthLine(vars: Partial<Env>): Promise<string> {
  const { response } = await invoke(new Request('https://worker.dev/'), { ...env, ...vars });
  return response.text();
}

describe('worker.fetch', () => {
  it('GET / names the build it is running, so a stale deploy is visible', async () => {
    // The whole point of the stamp (ALF-149): comparing this against `git rev-parse origin/main`
    // answers "is production current?" in one curl. Without it a Worker running month-old code
    // is indistinguishable from a fresh one.
    const { response } = await invoke(new Request('https://worker.dev/'), {
      ...env,
      WORKER_VERSION: 'abc1234',
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      'alfred workers ok (build abc1234; classifier claude-haiku-4-5 @ America/Chicago; comms ingest unconfigured; reader claude-sonnet-5 cap 30; instapaper unconfigured; telegram unconfigured; digest off; today alert off; wiki ac3charland/knowledge)',
    );
  });

  it('GET / reports an UNSTAMPED build when no version was injected at deploy', async () => {
    // A hand-run `wrangler deploy` passes no --var, so it lands unstamped. That is itself the
    // signal — the deploy did not come from CI, so nothing vouches for which commit it carries.
    const { response } = await invoke(new Request('https://worker.dev/'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      'alfred workers ok (build unstamped; classifier claude-haiku-4-5 @ America/Chicago; comms ingest unconfigured; reader claude-sonnet-5 cap 30; instapaper unconfigured; telegram unconfigured; digest off; today alert off; wiki ac3charland/knowledge)',
    );
  });

  it('GET / reports the RESOLVED classifier config, not the defaults it was written against', async () => {
    // The deploy passes `--var WORKER_VERSION:<sha>`, and this is the first release to put
    // anything else in [vars]. If a CLI --var ever shadowed the file's vars rather than merging
    // with them, the classifier would quietly run on its defaults in production with no symptom
    // at all; reporting what actually resolved turns that into one curl.
    const { response } = await invoke(new Request('https://worker.dev/'), {
      ...env,
      CLASSIFIER_MODEL: 'claude-sonnet-5',
      CLASSIFIER_TIMEZONE: 'Europe/London',
    });
    expect(await response.text()).toBe(
      'alfred workers ok (build unstamped; classifier claude-sonnet-5 @ Europe/London; comms ingest unconfigured; reader claude-sonnet-5 cap 30; instapaper unconfigured; telegram unconfigured; digest off; today alert off; wiki ac3charland/knowledge)',
    );
  });

  it('GET / says whether Telegram is configured, never what with, and never calls Telegram', async () => {
    const spy = spyOnFetch();
    const telegram = {
      TELEGRAM_BOT_TOKEN: ['111222333', ':', 'CCH', 'z'.repeat(32)].join(''),
      TELEGRAM_CHAT_ID: '424242',
      ALFRED_APP_URL: 'https://alfred-six-gamma.vercel.app',
    };

    const configured = await invoke(new Request('https://worker.dev/'), { ...env, ...telegram });
    const text = await configured.response.text();
    expect(text).toContain('; telegram configured; ');
    expect(text).not.toContain(telegram.TELEGRAM_BOT_TOKEN);
    expect(text).not.toContain(telegram.TELEGRAM_CHAT_ID);

    // Any one of the three missing turns the whole channel off.
    for (const name of Object.keys(telegram) as (keyof typeof telegram)[]) {
      const { [name]: _unset, ...partial } = telegram;
      const missing = await invoke(new Request('https://worker.dev/'), { ...env, ...partial });
      expect(await missing.response.text()).toContain('; telegram unconfigured; ');
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('GET / reports the digest’s time and model, or that it is off and why', async () => {
    expect(await healthLine({ DIGEST_TIME: '07:00', DIGEST_MODEL: 'claude-sonnet-5' })).toContain(
      '; digest 07:00 · claude-sonnet-5; ',
    );
    expect(await healthLine({ DIGEST_TIME: '', DIGEST_MODEL: 'claude-sonnet-5' })).toContain(
      '; digest off; ',
    );
    expect(await healthLine({ DIGEST_TIME: '7am', DIGEST_MODEL: 'claude-sonnet-5' })).toContain(
      '; digest off (DIGEST_TIME invalid); ',
    );
  });

  it('GET / reports the evening round-up’s time, or that it is off and why', async () => {
    expect(await healthLine({ TODAY_ALERT_TIME: '20:10' })).toContain('; today alert 20:10; ');
    expect(await healthLine({ TODAY_ALERT_TIME: '' })).toContain('; today alert off; ');
    expect(await healthLine({ TODAY_ALERT_TIME: '8pm' })).toContain(
      '; today alert off (TODAY_ALERT_TIME invalid); ',
    );
  });

  it('GET / says whether the To Reader leg has its four Instapaper secrets, never what they are', async () => {
    const secrets = {
      INSTAPAPER_CONSUMER_KEY: 'ck-secret',
      INSTAPAPER_CONSUMER_SECRET: 'cs-secret',
      INSTAPAPER_ACCESS_TOKEN: 'tk-secret',
      INSTAPAPER_ACCESS_TOKEN_SECRET: 'ts-secret',
    };
    const configured = await invoke(new Request('https://worker.dev/'), { ...env, ...secrets });
    const text = await configured.response.text();
    expect(text).toContain('; instapaper configured; ');
    for (const value of Object.values(secrets)) expect(text).not.toContain(value);

    // A blank secret is a missing one — the leg is off, and says so.
    const blank = await invoke(new Request('https://worker.dev/'), {
      ...env,
      ...secrets,
      INSTAPAPER_ACCESS_TOKEN: '  ',
    });
    expect(await blank.response.text()).toContain('; instapaper unconfigured; ');
  });

  it('404s an unknown route', async () => {
    const { response } = await invoke(new Request('https://worker.dev/nope'));
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('not found');
  });

  it('rejects a webhook with an invalid signature (401)', async () => {
    const request = await webhookRequest(prPayload({}), { secret: 'wrong-secret' });
    const { response } = await invoke(request);
    expect(response.status).toBe(401);
    // Assert the JSON body and Content-Type so the response shape can't be emptied unnoticed.
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ error: 'invalid signature' });
  });

  it('404s a non-GET request to the health path', async () => {
    // The method check on the health route must hold: a POST to '/' is not a health check.
    const { response } = await invoke(new Request('https://worker.dev/', { method: 'POST' }));
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('not found');
  });

  it('404s a GET to the webhook path (method must be POST)', async () => {
    const { response } = await invoke(
      new Request('https://worker.dev/github/webhook', { method: 'GET' }),
    );
    expect(response.status).toBe(404);
  });

  it('404s a POST to an unknown path (pathname must match the webhook route)', async () => {
    const { response } = await invoke(
      new Request('https://worker.dev/elsewhere', { method: 'POST' }),
    );
    expect(response.status).toBe(404);
  });

  it('400s a webhook whose body is not valid JSON', async () => {
    const body = 'not json{';
    const signature = await sign(env.GITHUB_WEBHOOK_SECRET, body);
    const request = new Request('https://worker.dev/github/webhook', {
      method: 'POST',
      headers: { 'X-Hub-Signature-256': signature, 'X-GitHub-Event': 'pull_request' },
      body,
    });
    const { response } = await invoke(request);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid JSON' });
  });

  it('ignores a no-op action (neither opened nor closed) as a benign 200', async () => {
    const request = await webhookRequest(
      prPayload({
        action: 'synchronize',
        body: alfredBlock(['alfred-ticket: ALF-42', 'phase: implementation']),
      }),
    );
    const { response } = await invoke(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: "no-op for action 'synchronize'" });
  });

  it('ignores non-pull_request events', async () => {
    const request = await webhookRequest({ zen: 'hi' }, { event: 'ping' });
    const { response } = await invoke(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: 'not a pull_request event' });
  });

  describe('a push', () => {
    const summary: wikiSync.WikiSyncSummary = {
      ok: true,
      commitOid: 'c'.repeat(40),
      changed: 2,
      removed: 0,
      pending: 0,
    };

    it("to the wiki repo's main queues a sync in the background and answers 202", async () => {
      const sync = jest.spyOn(wikiSync, 'syncWiki').mockResolvedValue(summary);
      jest.spyOn(console, 'log').mockImplementation(discard);
      const fetchSpy = spyOnFetch();

      const { response, background } = await invoke(await pushRequest());

      expect(response.status).toBe(202);
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(await response.json()).toEqual({ sync: 'queued' });
      await background;
      expect(sync).toHaveBeenCalledTimes(1);
      expect(sync.mock.calls[0]?.[0]).toBe(env);
      // The webhook itself spends nothing: every subrequest belongs to the sync.
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('pins the sync to the invocation with waitUntil, so the runtime does not cut it short', async () => {
      // A bare `void runWikiSync(env)` would also call the sync — but the runtime tears the
      // invocation down once the response is sent, killing it part-way. The sync must be the ONE
      // task handed to ctx.waitUntil, and that task must still be pending until the sync settles.
      let resolveSync: (summary: wikiSync.WikiSyncSummary) => void = discard;
      const deferred = new Promise<wikiSync.WikiSyncSummary>((resolve) => {
        resolveSync = resolve;
      });
      jest.spyOn(wikiSync, 'syncWiki').mockReturnValue(deferred);
      jest.spyOn(console, 'log').mockImplementation(discard);
      const tasks: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (promise: Promise<unknown>) => {
          tasks.push(promise);
        },
      } as unknown as FetchArgs[2];

      const response = await worker.fetch(await pushRequest(), env, ctx);

      expect(response.status).toBe(202);
      expect(tasks).toHaveLength(1);
      let settled = false;
      const task = tasks[0]?.then(() => {
        settled = true;
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(false);

      resolveSync(summary);
      await task;
      expect(settled).toBe(true);
    });

    it('logs the background run, and a sync that rejects is logged rather than left unhandled', async () => {
      jest
        .spyOn(wikiSync, 'syncWiki')
        .mockRejectedValue(new Error('Supabase upsert wiki_sync failed: 503'));
      const errors: string[] = [];
      jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        errors.push(args.map(String).join(' '));
      });

      const { response, background } = await invoke(await pushRequest());

      expect(response.status).toBe(202);
      await expect(background).resolves.toBeDefined();
      expect(errors).toEqual(['wiki sync: threw: Supabase upsert wiki_sync failed: 503']);
    });

    it.each([
      ['on another branch', { ref: 'refs/heads/feature' }],
      ['of a tag', { ref: 'refs/tags/main' }],
      ['from another repo', { fullName: 'ac3charland/alfred' }],
    ])('%s is ignored with a 200, and syncs nothing', async (_label, overrides) => {
      const sync = jest.spyOn(wikiSync, 'syncWiki');

      const { response, background } = await invoke(await pushRequest(overrides));

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        ignored: 'not a push to ac3charland/knowledge main',
      });
      await background;
      expect(sync).not.toHaveBeenCalled();
    });

    it('with a bad signature is refused (401) before anything is read', async () => {
      const sync = jest.spyOn(wikiSync, 'syncWiki');

      const { response } = await invoke(await pushRequest({ secret: 'wrong-secret' }));

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'invalid signature' });
      expect(sync).not.toHaveBeenCalled();
    });

    it('whose body is not JSON is a 400', async () => {
      const body = 'not json';
      const request = new Request('https://worker.dev/github/webhook', {
        method: 'POST',
        headers: {
          'X-Hub-Signature-256': await sign(env.GITHUB_WEBHOOK_SECRET, body),
          'X-GitHub-Event': 'push',
        },
        body,
      });

      const { response } = await invoke(request);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'invalid JSON' });
    });

    it('whose body is a bare JSON null is ignored, not a crash', async () => {
      const sync = jest.spyOn(wikiSync, 'syncWiki');
      const body = 'null';
      const request = new Request('https://worker.dev/github/webhook', {
        method: 'POST',
        headers: {
          'X-Hub-Signature-256': await sign(env.GITHUB_WEBHOOK_SECRET, body),
          'X-GitHub-Event': 'push',
        },
        body,
      });

      const { response, background } = await invoke(request);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        ignored: 'not a push to ac3charland/knowledge main',
      });
      await background;
      expect(sync).not.toHaveBeenCalled();
    });

    it('never makes a pull_request event sync the wiki', async () => {
      const sync = jest.spyOn(wikiSync, 'syncWiki');
      spyOnFetch().mockResolvedValue(Response.json([{ ref: 'ALF-42' }], { status: 200 }));

      const { response, background } = await invoke(
        await webhookRequest(
          prPayload({
            fullName: env.WIKI_REPO,
            body: alfredBlock(['alfred-ticket: ALF-42', 'phase: implementation']),
          }),
        ),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        ok: true,
        tickets: ['ALF-42'],
        state: 'ready_for_review',
      });
      await background;
      expect(sync).not.toHaveBeenCalled();
    });
  });

  it('ignores a PR with no alfred block', async () => {
    const request = await webhookRequest(prPayload({ body: 'just a normal PR' }));
    const { response } = await invoke(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: 'no alfred frontmatter block' });
  });

  describe('a PR whose branch is not in this repo', () => {
    // The repo is public, so anyone can open a PR from a fork, with any alfred block in it.
    const events = [
      ['an implementation PR opening', { action: 'opened' }, 'implementation'],
      ['an implementation PR closing unmerged', { action: 'closed' }, 'implementation'],
      ['a draft flip', { action: 'converted_to_draft', draft: true }, 'implementation'],
      ['a spike PR opening', { action: 'opened' }, 'spike'],
      ['a refinement PR closing unmerged', { action: 'closed' }, 'refinement'],
      ['an epic refinement PR opening', { action: 'opened' }, 'epic-refinement'],
      ['a merged refinement PR', { action: 'closed', merged: true, mergeSha: 'abc' }, 'refinement'],
    ] as const;

    it.each(events)('moves no ticket and fetches nothing: %s', async (_name, event, phase) => {
      const spy = mockRoutedFetch();
      const body = alfredBlock([
        'alfred-ticket: ALF-42',
        `phase: ${phase}`,
        'spec-path: docs/specs/ALF-42.html',
      ]);

      const { response, background } = await invoke(
        await webhookRequest(prPayload({ ...event, body, headRepo: 'stranger/alfred' })),
      );
      await background;

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ignored: 'pull request from another repository' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('is ignored when the payload does not say where its branch lives', async () => {
      const spy = mockRoutedFetch();
      const { response } = await invoke(
        await webhookRequest({
          action: 'opened',
          pull_request: {
            body: alfredBlock(['alfred-ticket: ALF-42', 'phase: implementation']),
            html_url: 'https://github.com/ac3charland/alfred/pull/5',
            merged: false,
          },
          repository: { full_name: 'ac3charland/alfred' },
        }),
      );

      expect(await response.json()).toEqual({ ignored: 'pull request from another repository' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('is still ignored once its fork is deleted and the head repo is null', async () => {
      const spy = mockRoutedFetch();
      const body = alfredBlock(['alfred-ticket: ALF-42', 'phase: implementation']);

      const { response } = await invoke(
        await webhookRequest(prPayload({ action: 'closed', body, headRepo: WIRE_NULL })),
      );

      expect(await response.json()).toEqual({ ignored: 'pull request from another repository' });
      expect(spy).not.toHaveBeenCalled();
    });
  });

  it('advances a ticket when an implementation PR opens', async () => {
    const spy = spyOnFetch().mockResolvedValue(Response.json([{ ref: 'ALF-42' }], { status: 200 }));

    const request = await webhookRequest(
      prPayload({
        action: 'opened',
        body: alfredBlock(['alfred-ticket: ALF-42', 'phase: implementation']),
      }),
    );
    const { response } = await invoke(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      tickets: ['ALF-42'],
      state: 'ready_for_review',
    });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://proj.supabase.co/rest/v1/code_items?ref=eq.ALF-42');
    expect(init.body).toContain('"factory_state":"ready_for_review"');
    expect(init.body).toContain('"implementation_pr_url"');
  });

  it("advances a ticket for a PR in another project repo, from that repo's own branch", async () => {
    const spy = mockRoutedFetch();
    const body = alfredBlock(['alfred-ticket: OTH-7', 'phase: implementation']);

    const { response } = await invoke(
      await webhookRequest(prPayload({ body, fullName: 'ac3charland/other-project' })),
    );

    expect(await response.json()).toEqual({
      ok: true,
      tickets: ['OTH-7'],
      state: 'ready_for_review',
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  describe('an implementation PR in draft (the agent review gate)', () => {
    const body = alfredBlock(['alfred-ticket: ALF-42', 'phase: implementation']);

    /** Deliver one event and report the PATCH it made and the Worker's answer. */
    async function deliver(
      overrides: Parameters<typeof prPayload>[0],
      matchedRefs?: string[],
    ): Promise<{ urls: string[]; patch: unknown; answer: unknown }> {
      const spy = mockRoutedFetch(matchedRefs === undefined ? {} : { matchedRefs });
      const { response } = await invoke(await webhookRequest(prPayload({ body, ...overrides })));
      const calls = spy.mock.calls as [string, RequestInit][];
      expect(response.status).toBe(200);
      return {
        urls: calls.map(([url]) => url),
        patch: JSON.parse(calls[0]?.[1].body as string),
        answer: await response.json(),
      };
    }

    it('opened as a draft holds the story in agent review and records the PR', async () => {
      const { urls, patch, answer } = await deliver({ action: 'opened', draft: true });
      expect(answer).toEqual({ ok: true, tickets: ['ALF-42'], state: 'in_agent_review' });
      expect(patch).toEqual({
        factory_state: 'in_agent_review',
        implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/5',
      });
      // Opening is unconditional — no state guard on the URL.
      expect(urls).toEqual(['https://proj.supabase.co/rest/v1/code_items?ref=eq.ALF-42']);
    });

    it('opened with draft: false goes straight to ready for review', async () => {
      const { answer } = await deliver({ action: 'opened', draft: false });
      expect(answer).toMatchObject({ state: 'ready_for_review' });
    });

    it('marked ready → ready for review, guarded by the current state', async () => {
      const { urls, patch, answer } = await deliver({ action: 'ready_for_review', draft: false });
      expect(answer).toEqual({ ok: true, tickets: ['ALF-42'], state: 'ready_for_review' });
      expect(patch).toEqual({ factory_state: 'ready_for_review' });
      expect(urls).toEqual([
        'https://proj.supabase.co/rest/v1/code_items?ref=eq.ALF-42&factory_state=in.(in_development,in_agent_review)',
      ]);
    });

    it('converted back to draft → agent review, guarded by the current state', async () => {
      const { urls, patch } = await deliver({ action: 'converted_to_draft', draft: true });
      expect(patch).toEqual({ factory_state: 'in_agent_review' });
      expect(urls).toEqual([
        'https://proj.supabase.co/rest/v1/code_items?ref=eq.ALF-42&factory_state=in.(in_development,ready_for_review)',
      ]);
    });

    it('answers ok with no tickets when the guard matches no row (a late event)', async () => {
      const { answer } = await deliver({ action: 'ready_for_review' }, []);
      expect(answer).toMatchObject({ ok: true, tickets: [] });
    });

    it('guards every ref of a PR that names several', async () => {
      const { urls, answer } = await deliver({
        action: 'ready_for_review',
        body: alfredBlock(['alfred-ticket: ALF-1, ALF-2', 'phase: implementation']),
      });
      expect(answer).toMatchObject({ tickets: ['ALF-1', 'ALF-2'] });
      expect(urls).toHaveLength(2);
      for (const url of urls) {
        expect(url).toContain('&factory_state=in.(in_development,in_agent_review)');
      }
    });
  });

  it('snapshots the spec when a refinement PR merges', async () => {
    const markdown = '# ALF-42 — Spec\n\nThe body.';
    const contentsBody = JSON.stringify({
      content: toBase64Utf8(markdown),
      encoding: 'base64',
      sha: 'blobsha',
    });
    const spy = spyOnFetch().mockImplementation((input) => {
      const url = input as string;
      if (url.startsWith('https://api.github.com/')) {
        return Promise.resolve(new Response(contentsBody, { status: 200 }));
      }
      return Promise.resolve(Response.json([{ ref: 'ALF-42' }], { status: 200 }));
    });

    const request = await webhookRequest(
      prPayload({
        action: 'closed',
        merged: true,
        mergeSha: 'mergesha123',
        body: alfredBlock([
          'alfred-ticket: ALF-42',
          'phase: refinement',
          'spec-path: docs/specs/ALF-42.md',
        ]),
      }),
    );
    const { response, background } = await invoke(request);
    await background;

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      tickets: ['ALF-42'],
      state: 'ready_for_dev',
    });

    const calls = spy.mock.calls.map(([input]) => input as string);
    // The state PATCH, the GitHub Contents fetch, and the spec-snapshot PATCH all happened.
    expect(calls).toContain(
      'https://api.github.com/repos/ac3charland/alfred/contents/docs/specs/ALF-42.md?ref=mergesha123',
    );
    const snapshotBodies = spy.mock.calls
      .map(([, init]) => init?.body)
      .filter((body): body is string => typeof body === 'string');
    const snapshotBody = snapshotBodies.find((body) => body.includes('spec_markdown'));
    expect(snapshotBody).toBeDefined();
    expect(snapshotBody).toContain('# ALF-42 — Spec');
  });

  describe("landing a document in the Reader's list", () => {
    const LAND_URL = 'https://proj.supabase.co/rest/v1/rpc/land_project_doc';
    const SPEC = '<h1>Spec</h1><p id="change">The list gains a row.</p>';
    const NONE: unknown = JSON.parse('null');
    const HEAD = { sha: 'headsha', repo: { full_name: 'ac3charland/alfred' } };

    /** Deliver one event for a ticket's document and report every call the Worker made, in order. */
    async function deliver(
      pullRequest: Record<string, unknown>,
      options: { action?: string; phase?: string; tickets?: string; github?: () => Response } = {},
    ): Promise<{
      calls: { url: string; body: unknown }[];
      landings: Record<string, unknown>[];
      answer: unknown;
    }> {
      const { action = 'opened', phase = 'refinement', tickets = 'ALF-42' } = options;
      const github =
        options.github ??
        (() => Response.json({ content: toBase64Utf8(SPEC), encoding: 'base64', sha: 'blobsha' }));
      const spy = spyOnFetch().mockImplementation((input) => {
        const url = input as string;
        if (url.startsWith('https://api.github.com/')) return Promise.resolve(github());
        if (url === LAND_URL) return Promise.resolve(Response.json({ id: 'doc-1' }));
        return Promise.resolve(Response.json(url.includes('ALF-404') ? [] : [{ ref: 'x' }]));
      });
      const body = [
        alfredBlock([
          `alfred-ticket: ${tickets}`,
          `phase: ${phase}`,
          'spec-path: docs/specs/ALF-42.html',
        ]),
        'https://claude.ai/code/session_01ABC',
      ].join('\n\n');
      const { response, background } = await invoke(
        await webhookRequest({
          action,
          pull_request: {
            body,
            html_url: 'https://github.com/ac3charland/alfred/pull/5',
            merged: false,
            merge_commit_sha: NONE,
            state: 'open',
            updated_at: '2026-12-24T10:00:00Z',
            merged_at: NONE,
            head: HEAD,
            ...pullRequest,
          },
          repository: { full_name: 'ac3charland/alfred' },
        }),
      );
      await background;
      const calls = (spy.mock.calls as [string, RequestInit | undefined][]).map(([url, init]) => ({
        url,
        body: init?.body === undefined ? undefined : (JSON.parse(init.body as string) as unknown),
      }));
      return {
        calls,
        landings: calls
          .filter(({ url }) => url === LAND_URL)
          .map((call) => call.body as Record<string, unknown>),
        answer: await response.json(),
      };
    }

    const MERGED = {
      merged: true,
      merge_commit_sha: 'mergesha',
      state: 'closed',
      updated_at: '2026-12-24T12:00:05Z',
      merged_at: '2026-12-24T12:00:00Z',
    };

    it("lists a spec in review when its PR opens, with the branch's text", async () => {
      const { calls, landings } = await deliver({});
      expect(landings).toEqual([
        {
          p_ref: 'ALF-42',
          p_kind: 'spec',
          p_state: 'in_review',
          p_path: 'docs/specs/ALF-42.html',
          p_pr_url: 'https://github.com/ac3charland/alfred/pull/5',
          p_pr_updated_at: '2026-12-24T10:00:00Z',
          p_landed_at: '2026-12-24T10:00:00Z',
          p_sha: 'blobsha',
          p_body: SPEC,
          p_gist: 'The list gains a row.',
          p_session_id: 'session_01ABC',
        },
      ]);
      expect(calls.map(({ url }) => url)).toContain(
        'https://api.github.com/repos/ac3charland/alfred/contents/docs/specs/ALF-42.html?ref=headsha',
      );
      // The story keeps the approved spec only: a draft under review never reaches it.
      expect(JSON.stringify(calls[0]?.body)).not.toContain('spec_markdown');
    });

    it.each(['synchronize', 'edited', 'reopened'])(
      "re-lands the spec on %s, leaving the story's own state alone",
      async (action) => {
        const { calls, landings, answer } = await deliver({}, { action });
        expect(answer).toEqual({ ignored: `no-op for action '${action}'` });
        expect(landings).toMatchObject([{ p_ref: 'ALF-42', p_state: 'in_review' }]);
        expect(calls.filter(({ url }) => url.includes('/code_items'))).toEqual([]);
      },
    );

    it('ignores an edit to a PR that has already merged', async () => {
      const { calls } = await deliver(MERGED, { action: 'edited' });
      expect(calls).toEqual([]);
    });

    it("lands a merge at the merge's instant, after the story has the text, on one fetch", async () => {
      const { calls, landings } = await deliver(MERGED, { action: 'closed' });
      expect(landings).toMatchObject([
        {
          p_state: 'merged',
          p_pr_updated_at: '2026-12-24T12:00:05Z',
          p_landed_at: '2026-12-24T12:00:00Z',
          p_sha: 'blobsha',
        },
      ]);
      expect(calls.map(({ url }) => url)).toEqual([
        'https://proj.supabase.co/rest/v1/code_items?ref=eq.ALF-42',
        'https://api.github.com/repos/ac3charland/alfred/contents/docs/specs/ALF-42.html?ref=mergesha',
        'https://proj.supabase.co/rest/v1/code_items?ref=eq.ALF-42',
        LAND_URL,
      ]);
    });

    it.each([
      ['opens', {}, 'opened'],
      ['merges', MERGED, 'closed'],
    ] as const)(
      "still lands a document GitHub doesn't return when its PR %s",
      async (_when, pullRequest, action) => {
        for (const github of [
          () => new Response('nope', { status: 503 }),
          () => {
            throw new Error('network');
          },
        ]) {
          jest.spyOn(console, 'error').mockReturnValue();
          const { landings } = await deliver(pullRequest, { action, github });
          expect(landings).toMatchObject([{ p_ref: 'ALF-42', p_sha: NONE, p_body: NONE }]);
          jest.restoreAllMocks();
        }
      },
    );

    it('takes a spec whose PR closed unmerged off the list, without fetching it', async () => {
      const { calls, landings } = await deliver({ state: 'closed' }, { action: 'closed' });
      expect(landings).toMatchObject([{ p_ref: 'ALF-42', p_state: 'closed', p_sha: NONE }]);
      expect(calls.some(({ url }) => url.includes('api.github.com'))).toBe(false);
    });

    it("lists a spike's findings when its PR merges, and not before", async () => {
      const opened = await deliver({}, { phase: 'spike' });
      expect(opened.landings).toEqual([]);
      jest.restoreAllMocks();
      const { landings } = await deliver(MERGED, { action: 'closed', phase: 'spike' });
      // No gist: the Reader tick writes a spike's.
      expect(landings).toMatchObject([{ p_kind: 'spike', p_state: 'merged', p_gist: NONE }]);
    });

    it.each([
      { sha: 'x', repo: { full_name: 'stranger/alfred' } },
      { sha: 'x', repo: NONE },
    ])('never lists a document from a fork (%j)', async (head) => {
      for (const [pullRequest, action] of [
        [{ head }, 'opened'],
        [{ head }, 'synchronize'],
        [{ ...MERGED, head }, 'closed'],
      ] as const) {
        const { landings } = await deliver(pullRequest, { action });
        expect(landings).toEqual([]);
        jest.restoreAllMocks();
      }
    });

    it('gives each ticket of a batch PR its own row, bar one alfred has never heard of', async () => {
      const { landings } = await deliver(MERGED, {
        action: 'closed',
        tickets: 'ALF-1, ALF-404, ALF-2',
      });
      expect(landings.map((landing) => landing['p_ref'])).toEqual(['ALF-1', 'ALF-2']);
    });
  });

  it('records the PR url on the EPICS row when an epic-refinement PR opens', async () => {
    const spy = spyOnFetch().mockResolvedValue(Response.json([{ ref: 'ALF-12' }], { status: 200 }));

    const request = await webhookRequest(
      prPayload({
        action: 'opened',
        body: alfredBlock(['alfred-ticket: ALF-12', 'phase: epic-refinement']),
      }),
    );
    const { response } = await invoke(request);

    expect(response.status).toBe(200);
    // No `state` — epics have no factory_state, so the key is simply absent from the JSON.
    expect(await response.json()).toEqual({ ok: true, tickets: ['ALF-12'] });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://proj.supabase.co/rest/v1/epics?ref=eq.ALF-12');
    expect(init.body).toContain('"refinement_pr_url"');
    expect(init.body).not.toContain('factory_state');
  });

  it('patches and snapshots the EPICS row — never code_items — when an epic-refinement PR merges', async () => {
    const spec = '<!doctype html><html><body>Epic plan</body></html>';
    const contentsBody = JSON.stringify({
      content: toBase64Utf8(spec),
      encoding: 'base64',
      sha: 'epicblobsha',
    });
    const spy = spyOnFetch().mockImplementation((input) => {
      const url = input as string;
      if (url.startsWith('https://api.github.com/')) {
        return Promise.resolve(new Response(contentsBody, { status: 200 }));
      }
      return Promise.resolve(Response.json([{ ref: 'ALF-12' }], { status: 200 }));
    });

    const request = await webhookRequest(
      prPayload({
        action: 'closed',
        merged: true,
        mergeSha: 'mergesha456',
        body: alfredBlock([
          'alfred-ticket: ALF-12',
          'phase: epic-refinement',
          'spec-path: docs/specs/epics/ALF-12.html',
        ]),
      }),
    );
    const { response, background } = await invoke(request);
    await background;

    expect(await response.json()).toEqual({ ok: true, tickets: ['ALF-12'] });

    const supabaseCalls = spy.mock.calls
      .map(([input]) => input as string)
      .filter((url) => url.startsWith('https://proj.supabase.co/'));
    // Every write — the spec_path PATCH and the background snapshot — hit `epics`.
    expect(supabaseCalls).toEqual([
      'https://proj.supabase.co/rest/v1/epics?ref=eq.ALF-12',
      'https://proj.supabase.co/rest/v1/epics?ref=eq.ALF-12',
    ]);
    const bodies = spy.mock.calls
      .map(([, init]) => init?.body)
      .filter((body): body is string => typeof body === 'string');
    expect(bodies.some((body) => body.includes('docs/specs/epics/ALF-12.html'))).toBe(true);
    const snapshotBody = bodies.find((body) => body.includes('spec_markdown'));
    expect(snapshotBody).toContain('Epic plan');
    expect(snapshotBody).toContain('epicblobsha');
  });

  it('no-ops a closed-unmerged epic-refinement PR — nothing to revert, nothing patched', async () => {
    const spy = mockRoutedFetch();
    const request = await webhookRequest(
      prPayload({
        action: 'closed',
        merged: false,
        body: alfredBlock([
          'alfred-ticket: ALF-12',
          'phase: epic-refinement',
          'spec-path: docs/specs/epics/ALF-12.html',
        ]),
      }),
    );
    const { response, background } = await invoke(request);
    await background;

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: "no-op for action 'closed'" });
    expect(spy).not.toHaveBeenCalled();
  });

  it('reports only the tickets whose row actually matched (count > 0)', async () => {
    // Two tickets; Supabase matches ALF-1 but not ALF-2 (a ref we do not track). The response
    // must list only the matched ref — the `filter(count > 0)` is what does that.
    mockRoutedFetch({ matchedRefs: ['ALF-1'] });
    const request = await webhookRequest(
      prPayload({
        action: 'opened',
        body: alfredBlock(['alfred-ticket: ALF-1, ALF-2', 'phase: implementation']),
      }),
    );
    const { response } = await invoke(request);
    expect(await response.json()).toMatchObject({ tickets: ['ALF-1'] });
  });

  it('does not snapshot when the transition is not a refinement merge (snapshotSpec false)', async () => {
    // Refinement PR *opened* (snapshotSpec false), but with a spec-path and a merge sha present so
    // the only thing stopping a snapshot is the guard's first clause.
    const spy = mockRoutedFetch();
    const request = await webhookRequest(
      prPayload({
        action: 'opened',
        mergeSha: 'sha123',
        body: alfredBlock([
          'alfred-ticket: ALF-42',
          'phase: refinement',
          'spec-path: docs/specs/ALF-42.md',
        ]),
      }),
    );
    const { background } = await invoke(request);
    await background;
    expect(githubCalls(spy)).toHaveLength(0);
  });

  it('does not snapshot a refinement merge that carries no spec-path', async () => {
    const spy = mockRoutedFetch();
    const request = await webhookRequest(
      prPayload({
        action: 'closed',
        merged: true,
        mergeSha: 'sha123',
        body: alfredBlock(['alfred-ticket: ALF-42', 'phase: refinement']),
      }),
    );
    const { background } = await invoke(request);
    await background;
    expect(githubCalls(spy)).toHaveLength(0);
  });

  it('does not snapshot when no ticket row matched (nothing to attach the spec to)', async () => {
    const spy = mockRoutedFetch({ matchedRefs: [] });
    const request = await webhookRequest(
      prPayload({
        action: 'closed',
        merged: true,
        mergeSha: 'sha123',
        body: alfredBlock([
          'alfred-ticket: ALF-42',
          'phase: refinement',
          'spec-path: docs/specs/ALF-42.md',
        ]),
      }),
    );
    const { background } = await invoke(request);
    await background;
    expect(githubCalls(spy)).toHaveLength(0);
  });

  it('does not fetch the spec when owner/name/sha cannot be derived', async () => {
    // Refinement merge that would snapshot, but repository.full_name has no slash → name is
    // undefined, so the snapshot must bail before fetching GitHub.
    const spy = mockRoutedFetch();
    const request = await webhookRequest(
      prPayload({
        action: 'closed',
        merged: true,
        mergeSha: 'sha123',
        fullName: 'noslash',
        body: alfredBlock([
          'alfred-ticket: ALF-42',
          'phase: refinement',
          'spec-path: docs/specs/ALF-42.md',
        ]),
      }),
    );
    const { background } = await invoke(request);
    await background;
    expect(githubCalls(spy)).toHaveLength(0);
  });

  it('writes no spec snapshot when the GitHub fetch fails (best-effort)', async () => {
    const spy = mockRoutedFetch({ githubStatus: 404 });
    const request = await webhookRequest(
      prPayload({
        action: 'closed',
        merged: true,
        mergeSha: 'sha123',
        body: alfredBlock([
          'alfred-ticket: ALF-42',
          'phase: refinement',
          'spec-path: docs/specs/ALF-42.md',
        ]),
      }),
    );
    const { background } = await invoke(request);
    // The background work must resolve (not throw on the undefined spec) and write no snapshot.
    await background;
    expect(githubCalls(spy)).toHaveLength(1);
    const patchedSpec = spy.mock.calls
      .map(([, init]) => (init as RequestInit | undefined)?.body)
      .filter((body): body is string => typeof body === 'string')
      .some((body) => body.includes('spec_markdown'));
    expect(patchedSpec).toBe(false);
  });
});

/** Console output of one daily run, split the way the assertions want it. */
function captureConsole(): { logged: string[]; errors: string[] } {
  const logged: string[] = [];
  const errors: string[] = [];
  jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '));
  });
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  });
  return { logged, errors };
}

const priceLines = (output: { logged: string[]; errors: string[] }): string[] =>
  [...output.logged, ...output.errors].filter((line) => line.startsWith('model prices:'));

const retentionUnits = () => ({
  comms: jest
    .spyOn(commsScheduled, 'runCommsRetention')
    .mockResolvedValue({ deleted: 1, failures: [] }),
  reader: jest
    .spyOn(readerScheduled, 'runReaderRetention')
    .mockResolvedValue({ swept: 1, failures: [] }),
});

/** A notify invocation's scheduled time, at this minute of an hour. */
const at = (minute: number) => Date.UTC(2031, 0, 15, 21, minute);

/** A notify tick that sent one ping, having spent this many subrequests. */
const ticked = (subrequests: number): notifyTick.NotifyTickSummary => ({
  claimed: 1,
  sent: 1,
  failed: 0,
  abandoned: 0,
  aborted: false,
  failures: [],
  subrequests,
});

/** Stand in for both units; `lines` takes what they and the handler do, in order. */
function stubNotifyMinute(subrequests: number, summary: toInbox.ToInboxSummary) {
  const lines: string[] = [];
  jest.spyOn(notifyTick, 'runNotifyTick').mockImplementation(async () => {
    await Promise.resolve();
    lines.push('(tick done)');
    return ticked(subrequests);
  });
  const leg = jest.spyOn(toInbox, 'runToInboxLeg').mockImplementation(() => {
    lines.push('(leg started)');
    return Promise.resolve(summary);
  });
  for (const level of ['log', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
  }
  return { leg, lines };
}

describe('worker.scheduled', () => {
  /**
   * A cron invocation carries no request — only which schedule fired, plus `env` and the
   * execution context. The Worker runs two schedules from one handler, so the cron expression is
   * the only thing that says which units this invocation owes.
   */
  const controllerFor = (
    cron: string,
    // Minute 0: a notify invocation that owes only the notify tick.
    scheduledTime = Date.UTC(2031, 0, 15, 21, 0),
  ): Parameters<typeof worker.scheduled>[0] =>
    ({ cron, scheduledTime }) as unknown as Parameters<typeof worker.scheduled>[0];
  const controller = controllerFor(TICK_CRON);
  const background: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => background.push(promise),
  } as unknown as Parameters<typeof worker.scheduled>[2];

  /** What the daily run's wiki sync reports unless a test says otherwise. */
  const syncedSummary: wikiSync.WikiSyncSummary = {
    ok: true,
    commitOid: 'abcdef1234567890abcdef1234567890abcdef12',
    changed: 3,
    removed: 1,
    pending: 0,
  };
  const WIKI_LINE = 'wiki sync: 3 changed, 1 removed, 0 pending at abcdef1';

  /** What the daily run's price refresh reports unless a test says otherwise. */
  const unchangedPrices: pricingRefresh.PriceRefreshSummary = {
    outcome: 'unchanged',
    models: 19,
    repriced: 0,
  };
  const PRICE_LINE = 'model prices: unchanged · 19 models · repriced 0 sessions';

  // The sync is its own module with its own suite; here it is only a unit the dispatch must
  // call, in order. Stubbed for every test so no schedule reaches GitHub by accident.
  // The price refresh likewise has its own suite; it is stubbed so no schedule reaches Anthropic's
  // pricing page by accident.
  let sync: jest.SpiedFunction<typeof wikiSync.syncWiki>;
  let prices: jest.SpiedFunction<typeof pricingRefresh.runPriceRefresh>;
  beforeEach(() => {
    sync = jest.spyOn(wikiSync, 'syncWiki').mockResolvedValue(syncedSummary);
    prices = jest.spyOn(pricingRefresh, 'runPriceRefresh').mockResolvedValue(unchangedPrices);
  });

  it('runs a classifier sweep, and resolves only once the sweep has finished', async () => {
    // The handler must AWAIT its own work: a scheduled invocation is torn down when the promise
    // it returns settles, so a fire-and-forget sweep would be killed part-way through.
    let settled = false;
    const spy = spyOnFetch().mockImplementation(async () => {
      await Promise.resolve();
      settled = true;
      return Response.json([], { status: 200 });
    });

    await worker.scheduled(controller, env, ctx);

    expect(settled).toBe(true);
    // The Inbox sweep goes first and asks its one question. Nothing eligible means zero model
    // calls — for either classifier — because a steady state where everything is triaged is a
    // steady state where nothing is judged.
    // Cast, like every other URL assertion in this file: the Worker only ever fetches strings.
    const urls = spy.mock.calls.map(([called]) => called as string);
    expect(urls[0]).toContain('/rest/v1/items?');
    expect(urls[0]).toContain('classified_at=is.null');
    expect(urls.filter((url) => url.includes('api.anthropic.com'))).toEqual([]);
  });

  it('spends nothing on the model when the API key binding has never been set', async () => {
    // Until someone runs `wrangler secret put` the binding is genuinely absent. Treating that as
    // an outage would burn an attempt on every eligible row every two minutes, so both sweeps
    // stop before they cost anything — and fixing the key later loses nothing.
    const spy = spyOnFetch().mockImplementation(() => Promise.resolve(Response.json([])));
    const { ANTHROPIC_API_KEY: _unset, ...withoutKey } = env;

    await worker.scheduled(controller, withoutKey, ctx);

    // The Inbox sweep writes nothing at all. The comms sweep writes exactly one row, because a
    // stalled classifier is a state the module has to report rather than a silence.
    // Cast, like every other URL assertion in this file: the Worker only ever fetches strings.
    const urls = spy.mock.calls.map(([called]) => called as string);
    expect(urls).toEqual([expect.stringContaining('comm_classifier_health')]);
  });

  it('runs the Inbox sweep and the comms JUDGE pass on the frequent cron — never the poll', async () => {
    // One Worker, one handler, three schedules — so the cron expression is what says which units
    // this invocation owes. Keeping the poll off this tick is the whole point of splitting them:
    // together they exhausted one invocation's 50-subrequest budget.
    spyOnFetch().mockResolvedValue(Response.json([]));
    const judge = jest
      .spyOn(commsScheduled, 'runCommsJudge')
      .mockResolvedValue({ gmail: undefined, sweep: undefined, failures: [] });
    const poll = jest.spyOn(commsScheduled, 'runCommsPoll');
    const retention = jest.spyOn(commsScheduled, 'runCommsRetention');

    await worker.scheduled(controllerFor(TICK_CRON), env, ctx);

    expect(judge).toHaveBeenCalledTimes(1);
    expect(poll).not.toHaveBeenCalled();
    expect(retention).not.toHaveBeenCalled();
  });

  it('runs only the Gmail poll on the poll cron, so it gets the invocation to itself', async () => {
    spyOnFetch().mockResolvedValue(Response.json([]));
    const poll = jest
      .spyOn(commsScheduled, 'runCommsPoll')
      .mockResolvedValue({ gmail: undefined, sweep: undefined, failures: [] });
    const judge = jest.spyOn(commsScheduled, 'runCommsJudge');
    const retention = jest.spyOn(commsScheduled, 'runCommsRetention');

    await worker.scheduled(controllerFor(POLL_CRON), env, ctx);

    expect(poll).toHaveBeenCalledTimes(1);
    // Not even the Inbox classifier sweep, which the frequent tick also carries: this invocation
    // exists so the poll has all 50 subrequests to itself.
    expect(judge).not.toHaveBeenCalled();
    expect(retention).not.toHaveBeenCalled();
  });

  it('runs only the notify tick on the every-minute cron', async () => {
    spyOnFetch().mockResolvedValue(Response.json([]));
    const notify = jest.spyOn(notifyTick, 'runNotifyTick').mockResolvedValue({
      claimed: 2,
      sent: 1,
      failed: 1,
      abandoned: 0,
      aborted: false,
      failures: ['task_due n2: HTTP 502'],
      subrequests: 5,
    });
    const judge = jest.spyOn(commsScheduled, 'runCommsJudge');
    const poll = jest.spyOn(commsScheduled, 'runCommsPoll');
    const retention = jest.spyOn(commsScheduled, 'runCommsRetention');
    const reader = jest.spyOn(readerScheduled, 'runReaderTick');
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(NOTIFY_CRON), env, ctx);

    expect(NOTIFY_CRON).toBe('* * * * *');
    expect(notify).toHaveBeenCalledTimes(1);
    for (const unit of [judge, poll, retention, reader, sync, prices]) {
      expect(unit).not.toHaveBeenCalled();
    }
    expect(logged).toContain('notify: 2 claimed, 1 sent, 1 failed, 0 abandoned');
    expect(errors).toContain('notify: task_due n2: HTTP 502');
  });

  describe('the To Inbox leg, on the notify cron', () => {
    const NOTIFY_LINE = 'notify: 1 claimed, 1 sent, 0 failed, 0 abandoned';

    const CLEAN = { listed: 3, captured: 2, moved: 1, failures: [] };

    it('runs at scheduled minutes 2, 7, 12 … 57 and no other', async () => {
      const { leg } = stubNotifyMinute(1, CLEAN);
      const ran: number[] = [];
      for (let minute = 0; minute < 60; minute += 1) {
        leg.mockClear();
        await worker.scheduled(controllerFor(NOTIFY_CRON, at(minute)), env, ctx);
        if (leg.mock.calls.length > 0) ran.push(minute);
      }
      expect(ran).toEqual([2, 7, 12, 17, 22, 27, 32, 37, 42, 47, 52, 57]);
    });

    it('never runs on another cron', async () => {
      const { leg } = stubNotifyMinute(1, CLEAN);
      jest.spyOn(commsScheduled, 'runCommsPoll').mockResolvedValue({
        gmail: undefined,
        sweep: undefined,
        failures: [],
      });
      await worker.scheduled(controllerFor(POLL_CRON, at(12)), env, ctx);
      expect(leg).not.toHaveBeenCalled();
    });

    it('starts only once the notify tick is done and logged, and logs its own line', async () => {
      const { lines } = stubNotifyMinute(1, {
        ...CLEAN,
        captured: 1,
        failures: ['bookmarks/move: down'],
      });
      await worker.scheduled(controllerFor(NOTIFY_CRON, at(2)), env, ctx);
      expect(lines).toEqual([
        '(tick done)',
        NOTIFY_LINE,
        '(leg started)',
        'to inbox: 3 listed, 1 TODO captured, 1 moved',
        'to inbox: bookmarks/move: down',
      ]);
    });

    it('says when it is unconfigured', async () => {
      const { lines } = stubNotifyMinute(1, { skipped: 'unconfigured' });
      await worker.scheduled(controllerFor(NOTIFY_CRON, at(2)), env, ctx);
      expect(lines).toContain('to inbox: skipped (unconfigured)');
    });

    it('needs its whole worst case left in the invocation’s 50 subrequests', async () => {
      const { leg, lines } = stubNotifyMinute(36, CLEAN);
      await worker.scheduled(controllerFor(NOTIFY_CRON, at(2)), env, ctx);
      expect(leg).toHaveBeenCalledTimes(1);
      expect(lines).toContain('to inbox: 3 listed, 2 TODOs captured, 1 moved');

      const short = stubNotifyMinute(37, CLEAN);
      short.leg.mockClear();
      await worker.scheduled(controllerFor(NOTIFY_CRON, at(2)), env, ctx);
      expect(short.leg).not.toHaveBeenCalled();
      expect(short.lines).toEqual(['(tick done)', NOTIFY_LINE, 'to inbox: skipped (budget)']);
    });
  });

  it('never schedules on an offset stepped range, which Cloudflare normalizes away', () => {
    // Learned in production. Cloudflare accepts `1-59/2 * * * *`, and its API echoes that string
    // back, but the scheduler runs the OFFSET-FREE form: the trigger fired on the even minute
    // alongside `*/2 * * * *` and reported ITSELF as `*/2 * * * *`. Dispatch is on the cron
    // string, so the Gmail poll became unreachable and every tick silently took the fall-through
    // branch. Any `<nonzero>-<end>/<step>` field can collapse onto another schedule the same way.
    const offsetStep = /(?:^|\s)([1-9]\d*)-\d+\/\d+(?=\s|$)/;
    for (const cron of [TICK_CRON, POLL_CRON, RETENTION_CRON, READER_CRON, NOTIFY_CRON]) {
      expect(cron).not.toMatch(offsetStep);
    }
  });

  it('dispatches on expressions that are all distinct, so no two schedules collide', () => {
    const crons = [TICK_CRON, POLL_CRON, RETENTION_CRON, READER_CRON, NOTIFY_CRON];
    expect(new Set(crons).size).toBe(crons.length);
  });

  it('dispatches on exactly the expressions wrangler.toml registers', () => {
    // The constants and the config are two copies of the same four strings; a schedule renamed
    // in one and not the other deploys a cron nothing handles.
    const toml = readFileSync(path.join(__dirname, '..', 'wrangler.toml'), 'utf8');
    const declared = /^crons = \[(.+)\]$/m.exec(toml)?.[1] ?? '';
    const registered = [...declared.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? '');

    // Compared as sets: which four schedules exist is the contract, their order in the file
    // is not.
    expect(new Set(registered)).toEqual(
      new Set([TICK_CRON, POLL_CRON, RETENTION_CRON, READER_CRON, NOTIFY_CRON]),
    );
  });

  it('ships Haiku 5.5 as the classifier and Sonnet 5.5 as the reader and the digest', () => {
    // Every model call switches thinking off with `thinkingOff`, which knows these ids; the
    // defaults are pinned rather than left to drift.
    const toml = readFileSync(path.join(__dirname, '..', 'wrangler.toml'), 'utf8');
    const shipped = (name: string) => new RegExp(`^${name} = "([^"]+)"$`, 'm').exec(toml)?.[1];

    expect(shipped('CLASSIFIER_MODEL')).toBe('claude-haiku-5-5');
    expect(shipped('READER_MODEL')).toBe('claude-sonnet-5-5');
    expect(shipped('DIGEST_MODEL')).toBe('claude-sonnet-5-5');
  });

  it('ships the evening round-up at 20:10', () => {
    const toml = readFileSync(path.join(__dirname, '..', 'wrangler.toml'), 'utf8');
    expect(/^TODAY_ALERT_TIME = "([^"]+)"$/m.exec(toml)?.[1]).toBe('20:10');
  });

  it('names an unrecognised cron in the log rather than taking the tick path in silence', async () => {
    // The fall-through is deliberate — a renamed schedule should keep triaging — but it is also
    // how an unreachable dispatch hides. `wrangler tail` has to be able to say the string arrived
    // and matched nothing.
    spyOnFetch().mockResolvedValue(Response.json([]));
    const warned: string[] = [];
    jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      warned.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor('7 * * * *'), env, ctx);

    expect(warned.join('\n')).toContain('7 * * * *');
  });

  it('runs only housekeeping on the daily cron', async () => {
    // Housekeeping is not triage: the daily schedule must not drag a model call along with it.
    const fetchSpy = spyOnFetch().mockResolvedValue(Response.json([]));
    const judge = jest.spyOn(commsScheduled, 'runCommsJudge');
    const poll = jest.spyOn(commsScheduled, 'runCommsPoll');
    const retention = jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: 12, failures: [] });
    const readerRetention = jest
      .spyOn(readerScheduled, 'runReaderRetention')
      .mockResolvedValue({ swept: 91, failures: [] });

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    expect(retention).toHaveBeenCalledTimes(1);
    expect(readerRetention).toHaveBeenCalledTimes(1);
    expect(prices).toHaveBeenCalledTimes(1);
    expect(prices.mock.calls[0]?.[0]).toBe(env);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync.mock.calls[0]?.[0]).toBe(env);
    expect(judge).not.toHaveBeenCalled();
    expect(poll).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('runs the price refresh after both retention sweeps and before the wiki sync', async () => {
    const retention = jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: 0, failures: [] });
    const readerRetention = jest
      .spyOn(readerScheduled, 'runReaderRetention')
      .mockResolvedValue({ swept: 0, failures: [] });
    jest.spyOn(console, 'log').mockImplementation(discard);

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    const [priceOrder = 0] = prices.mock.invocationCallOrder;
    expect(priceOrder).toBeGreaterThan(retention.mock.invocationCallOrder[0] ?? Infinity);
    expect(priceOrder).toBeGreaterThan(readerRetention.mock.invocationCallOrder[0] ?? Infinity);
    expect(priceOrder).toBeLessThan(sync.mock.invocationCallOrder[0] ?? 0);
  });

  it('runs the wiki sync AFTER both retention sweeps, as the snapshot safety net', async () => {
    const retention = jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: 0, failures: [] });
    const readerRetention = jest
      .spyOn(readerScheduled, 'runReaderRetention')
      .mockResolvedValue({ swept: 0, failures: [] });
    jest.spyOn(console, 'log').mockImplementation(discard);

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    const [syncOrder = 0] = sync.mock.invocationCallOrder;
    expect(syncOrder).toBeGreaterThan(retention.mock.invocationCallOrder[0] ?? Infinity);
    expect(syncOrder).toBeGreaterThan(readerRetention.mock.invocationCallOrder[0] ?? Infinity);
  });

  it('still syncs the wiki when both retention sweeps failed', async () => {
    jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: undefined, failures: ['comms retention: 500 upstream'] });
    jest
      .spyOn(readerScheduled, 'runReaderRetention')
      .mockResolvedValue({ swept: undefined, failures: ['reader retention: permission denied'] });
    jest.spyOn(console, 'log').mockImplementation(discard);
    jest.spyOn(console, 'error').mockImplementation(discard);

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('never lets a wiki sync that throws escape the scheduled handler — it is logged', async () => {
    jest.spyOn(commsScheduled, 'runCommsRetention').mockResolvedValue({ deleted: 4, failures: [] });
    jest.spyOn(readerScheduled, 'runReaderRetention').mockResolvedValue({ swept: 0, failures: [] });
    sync.mockRejectedValue(new Error('Supabase upsert wiki_sync failed: 503'));
    jest.spyOn(console, 'log').mockImplementation(discard);
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await expect(
      worker.scheduled(controllerFor(RETENTION_CRON), env, ctx),
    ).resolves.toBeUndefined();

    expect(errors).toEqual(['wiki sync: threw: Supabase upsert wiki_sync failed: 503']);
  });

  describe('the daily price refresh', () => {
    it('logs an appended table with its count, what changed and how many sessions were re-priced', async () => {
      retentionUnits();
      prices.mockResolvedValue({
        outcome: 'appended',
        models: 19,
        changed: ['claude-opus-5-5'],
        repriced: 212,
      });
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(priceLines(output)).toEqual([
        'model prices: appended · 19 models, 1 changed (claude-opus-5-5) · repriced 212 sessions',
      ]);
      expect(output.errors).toEqual([]);
    });

    it('lists a few changed models by id and counts the rest', async () => {
      retentionUnits();
      const changed = ['a', 'b', 'c', 'd', 'e'];
      prices.mockResolvedValue({ outcome: 'appended', models: 19, changed, repriced: 1 });
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(priceLines(output)).toEqual([
        'model prices: appended · 19 models, 5 changed (a, b, c, +2 more) · repriced 1 session',
      ]);
    });

    it('logs an unchanged table', async () => {
      retentionUnits();
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(priceLines(output)).toEqual([PRICE_LINE]);
      expect(output.errors).toEqual([]);
    });

    it('logs a rejected page with the reason and the table it kept', async () => {
      retentionUnits();
      prices.mockResolvedValue({
        outcome: 'rejected',
        reason: 'ordering violated: Claude Opus 6',
        kept: '2026-10-02',
      });
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(priceLines(output)).toEqual([
        'model prices: rejected (ordering violated: Claude Opus 6) · kept 2026-10-02 table',
      ]);
    });

    it('says so when a rejected page has no earlier table to keep', async () => {
      retentionUnits();
      prices.mockResolvedValue({
        outcome: 'rejected',
        reason: 'header not found',
        kept: undefined,
      });
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(priceLines(output)).toEqual([
        'model prices: rejected (header not found) · kept no table',
      ]);
    });

    it('logs a failed refresh as an error line, and every other unit still runs', async () => {
      const units = retentionUnits();
      prices.mockResolvedValue({ outcome: 'failed', error: 'page 503' });
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(output.errors).toEqual(['model prices: failed (page 503)']);
      expect(output.logged).toEqual([
        'comms retention: 1 messages deleted',
        'reader retention: 1 post swept',
        WIKI_LINE,
      ]);
      expect(units.comms).toHaveBeenCalledTimes(1);
      expect(units.reader).toHaveBeenCalledTimes(1);
      expect(sync).toHaveBeenCalledTimes(1);
    });

    it('survives the real refresh meeting a pricing page that is down', async () => {
      // No stubbed unit here: the refresh itself runs and its page fetch fails.
      prices.mockRestore();
      retentionUnits();
      const spy = spyOnFetch().mockResolvedValue(new Response('unavailable', { status: 503 }));
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(output.errors).toEqual(['model prices: failed (page 503)']);
      expect(sync).toHaveBeenCalledTimes(1);
    });

    it('still refreshes the prices when both retention sweeps failed', async () => {
      jest
        .spyOn(commsScheduled, 'runCommsRetention')
        .mockResolvedValue({ deleted: undefined, failures: ['comms retention: 500 upstream'] });
      jest.spyOn(readerScheduled, 'runReaderRetention').mockResolvedValue({
        swept: undefined,
        failures: ['reader retention: permission denied'],
      });
      const output = captureConsole();

      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

      expect(prices).toHaveBeenCalledTimes(1);
      expect(priceLines(output)).toEqual([PRICE_LINE]);
    });

    it('prints exactly one price line per run, and none on the other schedules', async () => {
      retentionUnits();
      const output = captureConsole();
      await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);
      expect(priceLines(output)).toHaveLength(1);

      spyOnFetch().mockResolvedValue(Response.json([]));
      jest
        .spyOn(commsScheduled, 'runCommsJudge')
        .mockResolvedValue({ gmail: undefined, sweep: undefined, failures: [] });
      jest
        .spyOn(commsScheduled, 'runCommsPoll')
        .mockResolvedValue({ gmail: undefined, sweep: undefined, failures: [] });
      jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
        discovered: 0,
        intake: 0,
        summarized: 0,
        refused: 0,
        countedFailures: 0,
        uncountedFailures: 0,
        pickFailures: [],
        skippedForCap: 0,
        skippedForBudget: 0,
        failures: [],
      });
      prices.mockClear();
      for (const cron of [TICK_CRON, POLL_CRON, READER_CRON]) {
        await worker.scheduled(controllerFor(cron), env, ctx);
      }

      expect(prices).not.toHaveBeenCalled();
    });
  });

  it('logs a recorded wiki sync failure as an error line', async () => {
    jest.spyOn(commsScheduled, 'runCommsRetention').mockResolvedValue({ deleted: 4, failures: [] });
    jest.spyOn(readerScheduled, 'runReaderRetention').mockResolvedValue({ swept: 0, failures: [] });
    sync.mockResolvedValue({ ok: false, error: 'GitHub GraphQL tree returned errors: rate limit' });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    expect(logged).toEqual([
      'comms retention: 4 messages deleted',
      'reader retention: 0 posts swept',
      PRICE_LINE,
    ]);
    expect(errors).toEqual([
      'wiki sync: failed (recorded in wiki_sync): GitHub GraphQL tree returned errors: rate limit',
    ]);
  });

  it('never syncs the wiki on the frequent, poll or reader schedules', async () => {
    spyOnFetch().mockResolvedValue(Response.json([]));
    jest
      .spyOn(commsScheduled, 'runCommsJudge')
      .mockResolvedValue({ gmail: undefined, sweep: undefined, failures: [] });
    jest
      .spyOn(commsScheduled, 'runCommsPoll')
      .mockResolvedValue({ gmail: undefined, sweep: undefined, failures: [] });
    jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 0,
      intake: 0,
      summarized: 0,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
    });
    jest.spyOn(console, 'log').mockImplementation(discard);

    for (const cron of [TICK_CRON, POLL_CRON, READER_CRON]) {
      await worker.scheduled(controllerFor(cron), env, ctx);
    }

    expect(sync).not.toHaveBeenCalled();
  });

  it('runs the reader sweep after the comms sweep, and a comms failure does not skip it', async () => {
    // Each is isolated by its own wrapper's try/catch — a comms outage must not stop the reader's
    // text from ageing out on schedule, and vice versa.
    jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: undefined, failures: ['comms retention: 500 upstream'] });
    const readerRetention = jest
      .spyOn(readerScheduled, 'runReaderRetention')
      .mockResolvedValue({ swept: 5, failures: [] });

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    expect(readerRetention).toHaveBeenCalledTimes(1);
  });

  it('logs a line per unit, including the ones that failed', async () => {
    // `wrangler tail` is the only window into a cron, so a tick that half-ran has to say so.
    spyOnFetch().mockResolvedValue(Response.json([]));
    jest.spyOn(commsScheduled, 'runCommsJudge').mockResolvedValue({
      gmail: undefined,
      sweep: undefined,
      failures: ['comms sweep: Supabase GET comm_messages failed: 500'],
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(TICK_CRON), env, ctx);

    expect(logged).toEqual([
      'classifier sweep: 0 eligible, 0 classified, 0 failed',
      'comms gmail poll: did not run',
      'comms classifier sweep: did not run',
    ]);
    expect(errors).toEqual(['comms: comms sweep: Supabase GET comm_messages failed: 500']);
  });

  it('runs only the reader tick on the reader cron, with the tick instant and nothing else', async () => {
    // The reader tick spends up to 44 of an invocation's 50 subrequests, so it can share with
    // nothing: not the classifier sweep, not the judge pass, not the poll.
    const fetchSpy = spyOnFetch().mockResolvedValue(Response.json([]));
    const reader = jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 0,
      intake: 0,
      summarized: 0,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
    });
    const judge = jest.spyOn(commsScheduled, 'runCommsJudge');
    const poll = jest.spyOn(commsScheduled, 'runCommsPoll');
    const retention = jest.spyOn(commsScheduled, 'runCommsRetention');

    await worker.scheduled(controllerFor(READER_CRON), env, ctx);

    expect(reader).toHaveBeenCalledTimes(1);
    expect(reader.mock.calls[0]?.[0]).toBe(env);
    expect(reader.mock.calls[0]?.[1]).toBeInstanceOf(Date);
    expect(judge).not.toHaveBeenCalled();
    expect(poll).not.toHaveBeenCalled();
    expect(retention).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('logs the reader tick as one line of counts plus one error per failure', async () => {
    jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 1,
      intake: 3,
      summarized: 2,
      refused: 0,
      countedFailures: 1,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: ['gmail: 503 upstream'],
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(READER_CRON), env, ctx);

    expect(logged).toEqual([
      'reader tick: 1 discovered, 3 taken in, 2 summarised, 0 refused, 1 counted failures, ' +
        '0 uncounted, 0 waiting on the cap, 0 left for the budget',
    ]);
    expect(errors).toEqual(['reader: gmail: 503 upstream']);
  });

  it('logs each failed pick with its reason, apart from the tick’s own failures', async () => {
    jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 0,
      intake: 1,
      summarized: 1,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: ['post p1: transport: 529 overloaded', 'post p2: truncated'],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
    });
    jest.spyOn(console, 'log').mockReturnValue();
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(READER_CRON), env, ctx);

    expect(errors).toEqual([
      'reader: auto-pick: post p1: transport: 529 overloaded',
      'reader: auto-pick: post p2: truncated',
    ]);
  });

  it('logs the To Reader leg as a second line of counts, and each Instapaper failure', async () => {
    jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 0,
      intake: 0,
      summarized: 2,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
      instapaper: {
        listed: 3,
        taken: 2,
        archived: 2,
        restored: 0,
        failures: ['bookmarks/archive: unavailable (HTTP 500)'],
      },
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(READER_CRON), env, ctx);

    expect(logged[1]).toBe('reader instapaper: 3 listed, 2 taken in, 2 archived, 0 restored');
    expect(errors).toEqual(['reader: instapaper: bookmarks/archive: unavailable (HTTP 500)']);
  });

  it('logs why the To Reader leg did not list, when it did not', async () => {
    jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 0,
      intake: 0,
      summarized: 0,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
      instapaper: { skipped: 'no free slot' },
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(READER_CRON), env, ctx);

    expect(logged[1]).toBe('reader instapaper: skipped (no free slot)');
  });

  it('logs the feed leg’s line, with its failure on stderr, ahead of the To Reader leg’s', async () => {
    jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 0,
      intake: 0,
      summarized: 0,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
      feed: { feedId: 'pub-feed', status: 'failed', taken: 0, failures: ['it answered 404'] },
      instapaper: { skipped: 'unconfigured' },
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(READER_CRON), env, ctx);

    expect(logged[1]).toBe('reader feed: pub-feed failed, 0 taken in');
    expect(logged[2]).toBe('reader instapaper: skipped (unconfigured)');
    expect(errors).toEqual(['reader: feed pub-feed: it answered 404']);
  });

  it('logs the document leg’s line, with each failure on stderr', async () => {
    const { logged, errors } = captureConsole();
    const tick = jest.spyOn(readerScheduled, 'runReaderTick');
    const counts = {
      discovered: 0,
      intake: 0,
      summarized: 0,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
    };
    tick.mockResolvedValueOnce({
      ...counts,
      docs: { doc: 'ALF-351', fetched: true, outcome: 'summarized', failures: ['no date'] },
    });
    tick.mockResolvedValueOnce({ ...counts, docs: { skipped: 'capped' } });
    await worker.scheduled(controllerFor(READER_CRON), env, ctx);
    await worker.scheduled(controllerFor(READER_CRON), env, ctx);
    expect(logged).toContain('reader docs: ALF-351 summarized, fetched');
    expect(logged).toContain('reader docs: skipped (capped)');
    expect(errors).toEqual(['reader: docs ALF-351: no date']);
  });

  it('logs why the feed leg polled nothing', async () => {
    jest.spyOn(readerScheduled, 'runReaderTick').mockResolvedValue({
      discovered: 0,
      intake: 0,
      summarized: 0,
      refused: 0,
      countedFailures: 0,
      uncountedFailures: 0,
      pickFailures: [],
      skippedForCap: 0,
      skippedForBudget: 0,
      failures: [],
      feed: { skipped: 'none due' },
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(READER_CRON), env, ctx);

    expect(logged[1]).toBe('reader feed: skipped (none due)');
  });

  it('logs what each retention sweep did, comms then reader', async () => {
    jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: 12, failures: [] });
    jest.spyOn(readerScheduled, 'runReaderRetention').mockResolvedValue({ swept: 1, failures: [] });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    expect(logged).toEqual([
      'comms retention: 12 messages deleted',
      // Singular: one post, like the comms gmail-poll line's 'account' / 'accounts' split.
      'reader retention: 1 post swept',
      PRICE_LINE,
      WIKI_LINE,
    ]);
  });

  it('logs a reader-prefixed error line when the reader sweep fails', async () => {
    jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: 12, failures: [] });
    jest.spyOn(readerScheduled, 'runReaderRetention').mockResolvedValue({
      swept: undefined,
      failures: ['reader retention: permission denied'],
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    expect(logged).toEqual([
      'comms retention: 12 messages deleted',
      'reader retention: did not run',
      PRICE_LINE,
      WIKI_LINE,
    ]);
    expect(errors).toEqual(['reader: reader retention: permission denied']);
  });

  it('says how far a half-run sweep got as well as that it broke', async () => {
    // Each batch is its own transaction, so a run that died on its third batch really did sweep
    // the first two — the log says both, rather than filing durable work under "did not run".
    jest
      .spyOn(commsScheduled, 'runCommsRetention')
      .mockResolvedValue({ deleted: 12, failures: [] });
    jest.spyOn(readerScheduled, 'runReaderRetention').mockResolvedValue({
      swept: 2,
      failures: ['reader retention: permission denied'],
    });
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    await worker.scheduled(controllerFor(RETENTION_CRON), env, ctx);

    expect(logged).toEqual([
      'comms retention: 12 messages deleted',
      'reader retention: 2 posts swept',
      PRICE_LINE,
      WIKI_LINE,
    ]);
    expect(errors).toEqual(['reader: reader retention: permission denied']);
  });
});

describe('worker.fetch — the comms ingest route', () => {
  const ingestEnv: Env = { ...env, COMMS_INGEST_HMAC_SECRET: 'daemon-secret' };

  /** Sign a body the way the Mac daemon does: over `${unix seconds}.${raw body}`. */
  async function ingestRequest(body: unknown): Promise<Request> {
    const raw = JSON.stringify(body);
    const timestamp = String(Math.floor(Date.now() / 1000));
    return new Request('https://worker.dev/comms/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alfred-Timestamp': timestamp,
        'X-Alfred-Signature': `sha256=${await hmacSha256Hex('daemon-secret', `${timestamp}.${raw}`)}`,
      },
      body: raw,
    });
  }

  const heartbeatBody = {
    version: 1,
    account: {
      key: 'imessage',
      kind: 'imessage',
      label: 'iMessage',
      owner_handles: ['+15125550123'],
      expected_interval_seconds: 300,
    },
    heartbeat: { ok: true, cursor: { rowid: 4 }, error: JSON.parse('null') as unknown },
    messages: [],
  };

  it('routes a signed POST to the ingest handler', async () => {
    // A fresh Response per call: a body can only be read once, so one shared instance would make
    // the second call fail on an already-consumed stream rather than on anything real.
    spyOnFetch().mockImplementation(() =>
      Promise.resolve(
        Response.json([
          {
            id: 'account-1',
            key: 'imessage',
            kind: 'imessage',
            label: 'iMessage',
            home: 'daemon',
            owner_handles: ['+15125550123'],
            enabled: true,
            expected_interval_seconds: 300,
            cursor: JSON.parse('null') as unknown,
            last_seen_at: JSON.parse('null') as unknown,
            last_error: JSON.parse('null') as unknown,
            last_error_at: JSON.parse('null') as unknown,
          },
        ]),
      ),
    );

    const { response } = await invoke(await ingestRequest(heartbeatBody), ingestEnv);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      expect.objectContaining({ accepted: 0, duplicates: 0, drained: 0 }),
    );
  });

  it('rejects an unsigned POST at the same route', async () => {
    const spy = spyOnFetch();
    const request = new Request('https://worker.dev/comms/ingest', {
      method: 'POST',
      body: JSON.stringify(heartbeatBody),
    });

    const { response } = await invoke(request, ingestEnv);

    expect(response.status).toBe(401);
    expect(spy).not.toHaveBeenCalled();
  });

  it('404s a GET to the ingest path (method must be POST)', async () => {
    const { response } = await invoke(
      new Request('https://worker.dev/comms/ingest', { method: 'GET' }),
      ingestEnv,
    );
    expect(response.status).toBe(404);
  });

  it('reports the ingest endpoint as configured on the health line', async () => {
    // Never the value — a health check names what is wired up, not what it is wired up with.
    const { response } = await invoke(new Request('https://worker.dev/'), ingestEnv);
    const text = await response.text();
    expect(text).toContain('comms ingest configured');
    expect(text).not.toContain('daemon-secret');
  });
});

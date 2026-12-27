// The two routes an article passes through, request by request, against the running app (see
// with-app.sh). POST /api/items is where a bare link becomes an article; POST /api/reader/articles
// saves links to (a stand-in) Instapaper and deletes only the items it confirmed. Deterministic:
// fixed ids, no clocks.
import { createServerClient } from '@supabase/ssr';

const { APP_URL, MOCK_URL, INGEST_API_KEY } = process.env;
const LINK = 'https://example.org/why-ferries-are-late';

// A session cookie, minted by the app's own auth library signing in against the mock.
const jar = new Map();
const auth = createServerClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => {
        for (const { name, value } of list) jar.set(name, value);
      },
    },
  },
);
const { error } = await auth.auth.signInWithPassword({
  email: 'demo@alfred.test',
  password: 'demo-password-123',
});
if (error) throw error;
const Cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');

async function post(url, body, headers = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, answer: await response.json() };
}

const seed = (state) => post(`${MOCK_URL}/__mock__/seed`, state);
const state = async () => (await fetch(`${MOCK_URL}/__mock__/state`)).json();

console.log('POST /api/items — the type each capture is given');
await seed({ items: [] });
for (const [label, body] of [
  ['just a link', { text: LINK }],
  ['words and a link', { text: `Read this ${LINK}` }],
  ['just a link, type given', { text: LINK, item_type: 'task' }],
]) {
  const { status, answer } = await post(`${APP_URL}/api/items`, body, {
    'x-api-key': INGEST_API_KEY,
  });
  console.log(`  ${label.padEnd(24)} → ${status} ${answer.item_type}`);
}

const item = (n, title, extra = {}) => ({
  id: `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`,
  title,
  item_type: 'article',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  sort_order: n,
  ...extra,
});

async function dispatch(label, items, options = {}) {
  await seed({ items, ...options });
  const { status, answer } = await post(
    `${APP_URL}/api/reader/articles`,
    { ids: items.map(({ id }) => id) },
    { Cookie },
  );
  const after = await state();
  console.log(`\n${label}`);
  console.log(`  → ${status} ${JSON.stringify(answer)}`);
  for (const { path, params } of after.instapaperRequests) {
    console.log(`  Instapaper got ${path} ${JSON.stringify(params)}`);
  }
  console.log(`  left in the Inbox: ${after.items.length}`);
}

console.log('\nPOST /api/reader/articles — dispatch');
await dispatch('a link, and a link with words and notes', [
  item(1, LINK),
  item(2, 'The harbour piece https://example.org/harbours', { notes: 'Mentioned at dinner.' }),
]);
await dispatch('Instapaper refuses', [item(1, LINK)], { instapaperErrorCode: 1221 });
await dispatch('no “To Reader” folder', [item(1, LINK)], { instapaperFolders: [] });
await dispatch('one of the two holds two links: nothing is sent at all', [
  item(1, LINK),
  item(2, 'https://example.org/a https://example.org/b'),
]);

/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { createClient } from '@/lib/supabase/server';
import { fetchLatestIngestPull } from '@/lib/wiki/ingest-pull';
import { getWikiConfig } from '@/lib/wiki/writer/config';

import { GET } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/wiki/ingest-pull', () => ({ fetchLatestIngestPull: jest.fn() }));
jest.mock('@/lib/wiki/writer/config', () => ({ getWikiConfig: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);
const mockFetchPull = jest.mocked(fetchLatestIngestPull);
const mockGetConfig = jest.mocked(getWikiConfig);

const CONFIG = { owner: 'o', name: 'n', token: 't', apiUrl: 'https://api.github.test' };
const PULL = { number: 8, url: 'https://github.com/o/n/pull/8', state: 'open' as const };
const REQUEST = new Request('http://localhost/api/wiki/ingest-pull');
const STUB_CONTEXT = { params: Promise.resolve({}) };

describe('GET /api/wiki/ingest-pull', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockCreateClient.mockResolvedValue(makeSupabaseDouble({}) as never);
    mockGetConfig.mockReturnValue(CONFIG);
  });

  it('answers the latest ingest PR', async () => {
    mockFetchPull.mockResolvedValue(PULL);

    const response = await GET(REQUEST, STUB_CONTEXT);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ pull: PULL });
  });

  it('answers null, asking GitHub nothing, on a deployment with no wiki token', async () => {
    mockGetConfig.mockReturnValue(undefined);

    const response = await GET(REQUEST, STUB_CONTEXT);

    await expect(response.json()).resolves.toEqual({ pull: null });
    expect(mockFetchPull).not.toHaveBeenCalled();
  });

  it('answers 502 and logs why when GitHub cannot be read', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('wiki: listing pull requests answered 403');
    mockFetchPull.mockRejectedValue(failure);

    const response = await GET(REQUEST, STUB_CONTEXT);

    expect(response.status).toBe(502);
    expect(error).toHaveBeenCalledWith('wiki: could not read the latest ingest PR', failure);
    error.mockRestore();
  });

  it('rejects an unauthenticated request with 401', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);

    const response = await GET(REQUEST, STUB_CONTEXT);

    expect(response.status).toBe(401);
    expect(mockFetchPull).not.toHaveBeenCalled();
  });
});

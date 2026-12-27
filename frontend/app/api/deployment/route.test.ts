/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { GET } from './route';

afterEach(() => {
  delete process.env.NEXT_PUBLIC_DEPLOYMENT_ID;
});

it('names the deployment the build was made for', async () => {
  process.env.NEXT_PUBLIC_DEPLOYMENT_ID = 'dpl_abc';
  const response = GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ deploymentId: 'dpl_abc' });
});

it.each([undefined, ''])('says null when the build had no id (%p)', async (id) => {
  if (id !== undefined) process.env.NEXT_PUBLIC_DEPLOYMENT_ID = id;
  expect(await GET().json()).toEqual({ deploymentId: null });
});

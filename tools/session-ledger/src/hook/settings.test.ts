import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface HookGroup {
  matcher?: string;
  hooks: { type: string; command: string; timeout: number }[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');
const settings = JSON.parse(readFileSync(path.join(here, 'settings-hooks.json'), 'utf8')) as {
  hooks: Record<string, HookGroup[]>;
};

describe('the hook settings', () => {
  it.each([
    ['SessionStart', 'session-start', 10],
    ['Stop', 'stop', 15],
  ])('runs %s as `%s` with a %d s timeout through the proxy', (event, argument, timeout) => {
    const groups = settings.hooks[event] ?? [];
    expect(groups).toHaveLength(1);
    expect(groups[0]?.hooks).toHaveLength(1);
    const [hook] = groups[0]?.hooks ?? [];

    expect(hook).toMatchObject({ type: 'command', timeout });
    expect(hook?.command).toContain('NODE_USE_ENV_PROXY=1 ');
    const script = /"\$CLAUDE_PROJECT_DIR\/([^"]+)" (\S+)$/.exec(hook?.command ?? '');
    expect(script?.[2]).toBe(argument);
    expect(existsSync(path.join(repoRoot, script?.[1] ?? 'missing'))).toBe(true);
  });

  it('records a session’s start once, not on every resume', () => {
    expect(settings.hooks['SessionStart']?.[0]?.matcher).toBe('startup');
    expect(Object.keys(settings.hooks)).toEqual(['SessionStart', 'Stop']);
  });
});

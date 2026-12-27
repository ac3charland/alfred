import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

/**
 * The hook runs from a session's shell, where `node_modules` may not exist: a missing package
 * must be impossible rather than handled, so nothing it loads may name one.
 */
function importsFrom(entry: string): { files: string[]; bare: string[] } {
  const files = [entry];
  const bare: string[] = [];
  for (const file of files) {
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName } of importedFiles) {
      if (fileName.startsWith('node:')) continue;
      if (!fileName.startsWith('.')) {
        bare.push(`${path.basename(file)} → ${fileName}`);
        continue;
      }
      const resolved = path.resolve(path.dirname(file), fileName);
      if (!files.includes(resolved)) files.push(resolved);
    }
  }
  return { files: files.map((file) => path.basename(file)), bare };
}

describe('the hook’s import graph', () => {
  it('reaches only node: builtins and relative modules', () => {
    const graph = importsFrom(fileURLToPath(new URL('cli.ts', import.meta.url)));

    expect(graph.bare).toEqual([]);
    // Guards the walk itself: an empty graph would pass the line above too.
    expect(graph.files).toEqual(expect.arrayContaining(['run.ts', 'transcript.ts', 'git.ts']));
  });
});

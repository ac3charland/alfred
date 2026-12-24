// Resolve the frontend's `@/…` path alias (and extensionless relative imports) to its .ts sources,
// so the demo can run the real drop logic under Node's built-in type stripping.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FRONTEND = fileURLToPath(new URL('../../../frontend/', import.meta.url));

registerHooks({
  resolve(specifier, context, next) {
    let target = specifier;
    if (specifier.startsWith('@/')) target = pathToFileURL(FRONTEND + specifier.slice(2)).href;
    else if (specifier.startsWith('.') && context.parentURL) target = new URL(specifier, context.parentURL).href;
    if (target !== specifier || specifier.startsWith('.')) {
      const path = fileURLToPath(target);
      if (!existsSync(path) && existsSync(`${path}.ts`)) return next(`${target}.ts`, context);
    }
    return next(target, context);
  },
});

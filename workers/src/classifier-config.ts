/**
 * The two classifier `[vars]`, validated once at the top of a sweep — shared by the Inbox sweep
 * and the Comms one, which need the same pair on every request they make.
 */

/** The vars as a sweep uses them, once both are known to have arrived. */
export interface ClassifierVars {
  CLASSIFIER_MODEL: string;
  CLASSIFIER_TIMEZONE: string;
}

/** The vars, or the names of the ones that did not arrive (absent or empty). */
export type ClassifierVarsResult =
  | { ok: true; vars: ClassifierVars }
  | { ok: false; missing: (keyof ClassifierVars)[] };

export function readClassifierVars(env: Partial<ClassifierVars>): ClassifierVarsResult {
  const { CLASSIFIER_MODEL: model = '', CLASSIFIER_TIMEZONE: timeZone = '' } = env;
  if (model !== '' && timeZone !== '') {
    return { ok: true, vars: { CLASSIFIER_MODEL: model, CLASSIFIER_TIMEZONE: timeZone } };
  }
  const names = ['CLASSIFIER_MODEL', 'CLASSIFIER_TIMEZONE'] as const;
  return { ok: false, missing: names.filter((name) => (env[name] ?? '') === '') };
}

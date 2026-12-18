// The standalone Trainer app has its own real-API browser acceptance suite.
// Keep the required journey visible when specs are renamed or removed.
const required = [
  'trainer-web-auth.spec.ts',
  'trainer-web-program-library.spec.ts',
  'trainer-web-draft-batch-save.spec.ts',
  'trainer-web-draft-structural-batch.spec.ts',
  'trainer-web-program-lifecycle.spec.ts',
  'trainer-web-program-assignment.spec.ts',
  'trainer-web-template-library.spec.ts',
  'trainer-web-template-lifecycle.spec.ts',
  'trainer-web-template-sharing.spec.ts',
];

export function selectTrainerWebSpecs(specs) {
  if (!Array.isArray(specs) || new Set(specs).size !== specs.length) {
    throw new Error('Trainer browser suite requires unique spec paths');
  }
  const selected = specs.filter(
    (spec) => spec.startsWith('trainer-web-') && spec.endsWith('.spec.ts'),
  );
  const missing = required.filter((spec) => !selected.includes(spec));
  if (missing.length) {
    throw new Error('Trainer browser suite is missing required specs: ' + missing.join(', '));
  }
  return selected;
}

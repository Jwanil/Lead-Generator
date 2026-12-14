import nextVitals from 'eslint-config-next/core-web-vitals';
import prettier from 'eslint-config-prettier';
import root from '../../eslint.config.js';

// The repo-wide rules plus Next.js's core-web-vitals rules (React, hooks, a11y, import and
// @next/next). Paths here are relative to apps/web, so the Next rules apply to this app only.
// Prettier goes last again so no Next rule re-enables a formatting rule.
const NEXT_FILES = ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'];

const config = [
  ...root,
  ...nextVitals.map((entry) => (entry.files ? entry : { ...entry, files: NEXT_FILES })),
  prettier,
];

export default config;

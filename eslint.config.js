// ESLint is used here only for the React hooks rules: type checking is tsc's job, and formatting
// is left as it is. `rules-of-hooks` catches a hook called after an early return, in a condition
// or in a loop, which tsc and vite build let through and React only reports at run time.
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['dist/', 'server/', 'node_modules/'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
];

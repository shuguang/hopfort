import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'src/api/generated'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-globals': [
        'error',
        {
          name: 'fetch',
          message: '禁止在业务代码直接使用裸 fetch，请统一通过 @/api/client（apiRequest / apiUpload / apiDownloadBlob）发请求。',
        },
        {
          name: 'alert',
          message: '禁止使用原生 alert，请使用 Toast 或 AppDialog。',
        },
        {
          name: 'confirm',
          message: '禁止使用原生 confirm，请使用 ConfirmDeleteDialog。',
        },
      ],
    },
  },
  {
    files: ['src/api/client.ts'],
    rules: {
      'no-restricted-globals': 'off',
    },
  },
);


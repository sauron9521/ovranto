const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const legacyFileSystem = {
  name: 'expo-file-system/legacy',
  message: 'Use the modern expo-file-system API.',
};

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/**', '.expo/**', 'android/**', 'ios/**'],
  },
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: [legacyFileSystem] }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "ImportExpression[source.value='expo-file-system/legacy']",
          message: legacyFileSystem.message,
        },
        {
          selector:
            "CallExpression[callee.name='require'][arguments.0.value='expo-file-system/legacy']",
          message: legacyFileSystem.message,
        },
      ],
    },
  },
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [legacyFileSystem],
          patterns: [
            {
              group: [
                '@/entities',
                '@/entities/**',
                '@/features',
                '@/features/**',
                '@/widgets',
                '@/widgets/**',
                '@/screens',
                '@/screens/**',
                '@/app',
                '@/app/**',
              ],
              message: 'Mobile shared code cannot import features, screens or routes.',
            },
          ],
        },
      ],
    },
  },
]);

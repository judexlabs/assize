import remandLintAll from '@judexlabs/remand-lint/oxlint/all' with { type: 'json' };
import { defineConfig, type UserConfig } from 'vite-plus';

const ignorePatterns = [
  'dist/**',
  'packages/*/dist/**',
  'apps/*/dist/**',
  '**/routeTree.gen.ts',
  '.tanstack/**',
  '.wrangler/**',
  '.worktrees/**',
];

export default defineConfig({
  fmt: {
    singleQuote: true,
    semi: true,
    sortPackageJson: true,
    ignorePatterns: [...ignorePatterns, 'docs/superpowers/**'],
  },
  lint: {
    extends: [remandLintAll as NonNullable<UserConfig['lint']>],
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
    overrides: [
      {
        files: ['packages/protocol/src/index.ts'],
        rules: {
          'remand-lint/max-exports-per-module': ['error', { max: 80 }],
        },
      },
      {
        files: ['packages/protocol/src/schemas.ts'],
        rules: {
          'remand-lint/max-exports-per-module': ['error', { max: 60 }],
        },
      },
      {
        files: ['packages/core/src/index.ts'],
        rules: {
          'remand-lint/max-exports-per-module': ['error', { max: 65 }],
        },
      },
      {
        files: ['apps/web/src/db/schema.ts'],
        rules: {
          'remand-lint/max-exports-per-module': ['error', { max: 20 }],
        },
      },
      {
        files: ['**/*.test.{ts,tsx}'],
        rules: {
          'remand-lint/no-double-type-assertion': 'off',
        },
      },
    ],
    ignorePatterns,
  },
  staged: {
    '*.{ts,tsx,js,jsx,mjs,json}': 'vp check --fix',
  },
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'protocol',
          environment: 'node',
          include: ['packages/protocol/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'sdk',
          environment: 'node',
          include: ['packages/sdk/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'core',
          environment: 'node',
          include: ['packages/core/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'cli',
          environment: 'node',
          include: ['packages/cli/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'web',
          environment: 'node',
          include: ['apps/web/**/*.test.{ts,tsx}'],
        },
      },
      {
        test: {
          name: 'tools',
          environment: 'node',
          include: ['tools/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      reporter: ['text', 'html'],
    },
  },
});

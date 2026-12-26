import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: {
      cli: 'src/index.ts',
    },
    format: ['esm'],
    dts: false,
    clean: true,
    platform: 'node',
    target: 'node24',
    fixedExtension: false,
    banner: {
      js: '#!/usr/bin/env node',
    },
    deps: {
      neverBundle: [
        '@judexlabs/assize-core',
        '@judexlabs/assize-protocol',
        '@modelcontextprotocol/sdk',
        'yaml',
        'zod',
      ],
    },
  },
});

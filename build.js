import { build } from 'esbuild';

await build({
  bundle: true,
  entryPoints: ['./src/cybermysql/index.ts'],
  outfile: './dist/server.js',
  platform: 'node',
  target: ['node22'],
  format: 'cjs',
  legalComments: 'inline',
  logLevel: 'info',
});

import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const outputDir = path.join(rootDir, 'test', 'output');
const bundlePath = path.join(outputDir, '.mint_u2r_qsys.renderer.runner.cjs');
const require = createRequire(import.meta.url);

await mkdir(outputDir, { recursive: true });

await build({
  entryPoints: [path.join(rootDir, 'tests', 'mint_u2r_qsys.renderer.runner.tsx')],
  outfile: bundlePath,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  sourcemap: 'inline',
  logLevel: 'silent',
});

require(bundlePath);

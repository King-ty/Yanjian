// Single source of truth for TS/TSX compilation used by both the node:test loader
// and scripts/coverage-gate.mjs. Keeping options identical guarantees V8 offsets match.
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { transformSync } from 'esbuild';

export async function transformModuleFile(filePath, cleanUrl) {
  const source = await readFile(filePath, 'utf8');
  if (filePath.endsWith('.tsx')) {
    const out = transformSync(source, {
      loader: 'tsx',
      format: 'esm',
      target: 'node22',
      jsx: 'automatic',
      sourcemap: 'inline',
      sourcesContent: true,
      sourcefile: filePath,
      legalComments: 'none',
    });
    // Extract inline source map JSON back out so callers have both code and parsed map.
    const m = /base64,([^"\s]+)\s*$/.exec(out.code);
    const mapJson = m ? Buffer.from(m[1], 'base64').toString('utf8') : null;
    return { code: out.code, mapJson };
  }
  const code = stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: cleanUrl });
  return { code, mapJson: null };
}

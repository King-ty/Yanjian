import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { transformModuleFile } from './transform-ts.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const target = pathToFileURL(path.join(rootDir, specifier.slice(2))).href;
    return nextResolve(target, context);
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  const cleanUrl = url.split('?')[0];
  if (cleanUrl.endsWith('.tsx') || cleanUrl.endsWith('.ts')) {
    const filePath = fileURLToPath(cleanUrl);
    const { code } = await transformModuleFile(filePath, cleanUrl);
    return { format: 'module', source: code, shortCircuit: true };
  }
  if (cleanUrl.endsWith('.css')) {
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  }
  return nextLoad(url, context);
}

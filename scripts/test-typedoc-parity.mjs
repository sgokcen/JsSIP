import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert(process.env.TOOLING_GLOB_NEGATIVE_ROOT, 'isolated official TypeDoc fixture required');
const before = await import(pathToFileURL(path.join(process.env.TOOLING_GLOB_NEGATIVE_ROOT, 'node_modules/typedoc/dist/lib/utils/fs.js')));
const after = await import(pathToFileURL(path.join(root, 'node_modules/typedoc/dist/lib/utils/fs.js')));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typedoc-parity-'));
let cases = 0;
try {
  for (const name of ['src/keep.ts', 'src/drop.js', 'src/.hidden.ts', 'src/deep/other.ts', 'lib/final.ts', 'node_modules/pkg/index.ts', 'src/[literal].ts', 'src/spaced name.ts']) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, '');
  }
  fs.symlinkSync('deep', path.join(dir, 'src/link'));
  const patterns = ['**/*.ts', 'src/**/*.ts', path.join(dir, 'src/**/*.ts'), path.join(dir, 'src/{keep,deep/*}.ts'), path.join(dir, 'src/\\[literal\\].ts'), path.join(dir, 'src/spaced name.ts'), '!' + path.join(dir, 'src/**/*.ts'), '!!' + path.join(dir, 'src/**/*.ts'), path.join(dir, '**/node_modules/**/*.ts'), path.join(dir, 'src/**/../lib/*.ts'), '#comment', path.join(dir, 'missing/**/*.ts'), '', path.join(dir, 'src/')];
  for (const pattern of patterns) {
    for (const options of [{}, {includeDirectories: true}, {followSymlinks: true}]) {
      assert.deepEqual(after.glob(pattern, dir, options), before.glob(pattern, dir, options), JSON.stringify({pattern, options}));
      cases++;
    }
  }
  assert(after.glob(path.join(dir, 'src/**/*.ts'), dir).includes(path.join(dir, 'src/keep.ts')));
  console.log(`${cases} actual TypeDoc filesystem parity cases passed`);
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}

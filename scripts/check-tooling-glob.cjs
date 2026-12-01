#!/usr/bin/env node
'use strict';

// Standalone native tooling guard. No network, SIP calls or parent checkout needed.
// Mirrored in the parent's automation/ci/tooling-glob-checks.cjs so API/frontend
// checks do not require a submodule checkout. Edit both copies together; the
// parent mobile/submodule entrypoint verifies byte parity before running them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { setImmediate: tick } = require('node:timers/promises');
const { spawnSync } = require('node:child_process');

const amplificationPattern = Array(8).fill('**/../a/b').join('/');

async function withFixture(action) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tooling-glob-'));
  try {
    for (const name of ['src/keep.js', 'src/drop.js', 'src/.hidden.js', 'lib/other.ts']) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), '');
    }
    return await action(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function checkMatcher(req) {
  const version = req('minimatch/package.json').version;
  assert(['11.0.10', '11.0.10+comunify.function-api.3'].includes(version), 'consumer resolved an unrepaired matcher');
  const { Minimatch, minimatch } = req('minimatch');
  assert.throws(() => new Minimatch(amplificationPattern, {
    optimizationLevel: 2, braceExpandMax: 8,
  }), { name: 'RangeError', message: "optimizationLevel 2: too many patterns from '**/..'" },
  'first-phase amplification exceeded its cap');
  const large = new Minimatch('{x,*}/{0..999}', { optimizationLevel: 2 });
  assert.equal(large.set.length, 1, 'numeric range must stay compact');
  assert(large.match('x/0'));
  assert(large.match('y/999'));
  assert(!large.match('y/1000'));
  assert(!large.match('.y/999'));
  assert(minimatch('src/keep.js', 'src/**/*.js'));
  assert(!minimatch('lib/other.ts', 'src/**/*.js'));
  assert(minimatch('src/keep.js', '!src/drop.js'));
  assert(!minimatch('src/drop.js', '!src/drop.js'));
  return { version, resolved: req.resolve('minimatch'), cap: 8, rangeRows: large.set.length };
}

function checkAmplification(glob) {
  let value;
  try {
    value = new glob.Glob(amplificationPattern, { braceExpandMax: 8 });
  } catch (error) {
    // Newer matchers reject the over-limit pattern before traversal.
    if (error instanceof RangeError && error.message === "optimizationLevel 2: too many patterns from '**/..'") {
      return 'rejected-at-limit';
    }
    throw error;
  }
  assert.equal(value.patterns.length, 8, 'glob embedded/raw matcher exceeded cap8');
  return value.patterns.length;
}

async function observeCancellation(glob, mode = 'promise') {
  return withFixture(async dir => {
    // Fifteen real directories: enough to expose post-abort recursion, bounded
    // even with the known-vulnerable upstream negative control.
    function tree(folder, depth) {
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'file.js'), '');
      if (depth) for (let i = 0; i < 2; i++) tree(path.join(folder, `d${i}`), depth - 1);
    }
    const cwd = path.join(dir, 'abort');
    tree(cwd, 3);
    const controller = new AbortController();
    const reason = new Error('bounded tooling cancellation');
    let reads = 0, afterAbort = 0, pending = 0, atReject = 0, rejected = false;
    const observedFS = { ...fs, readdir(folder, options, callback) {
      reads++;
      if (controller.signal.aborted) afterAbort++;
      pending++;
      fs.readdir(folder, options, (error, entries) => {
        try {
          if (!controller.signal.aborted) controller.abort(reason);
          callback(error, entries); // Real filesystem result, including errors.
        } finally { pending--; }
      });
    } };
    try {
      const options = { cwd, signal: controller.signal, fs: observedFS };
      if (mode === 'stream') {
        for await (const ignored of glob.globStream('**/*.js', options)) void ignored;
      } else {
        await glob.glob('**/*.js', options);
      }
    } catch (error) {
      rejected = error === reason;
      atReject = reads;
    }
    // Drain every real outstanding callback before measuring or deleting files.
    const deadline = Date.now() + 5000;
    do {
      await tick();
      assert(Date.now() < deadline, 'filesystem callbacks did not drain');
    } while (pending);
    assert(rejected, 'glob must reject with the supplied abort reason');
    assert(reads > 0, 'cancellation never exercised the real filesystem');
    return { reads, afterAbort, afterReject: reads - atReject, rejected };
  });
}

async function checkGlob(req) {
  assert.equal(req('glob/package.json').version, '14.0.7');
  const results = {};
  for (const name of ['glob', 'glob/raw']) {
    const glob = req(name); // Default contains embedded dependencies; test both.
    const cap = checkAmplification(glob);
    await withFixture(async cwd => {
      const options = { cwd, dot: true, ignore: '**/drop.js' };
      const expected = ['src/.hidden.js', 'src/keep.js'];
      assert.deepEqual(glob.globSync('**/*.js', options).sort(), expected);
      assert.deepEqual((await glob.glob('**/*.js', options)).sort(), expected);
      assert.deepEqual(await glob.glob('missing/**/*.js', options), []);
    });
    const cancellation = {};
    for (const mode of ['promise', 'stream']) {
      cancellation[mode] = await observeCancellation(glob, mode);
      assert.equal(cancellation[mode].afterAbort, 0, `${name} ${mode}: reads continued after abort`);
      assert.equal(cancellation[mode].afterReject, 0, `${name} ${mode}: reads continued after rejection`);
    }
    results[name] = { resolved: req.resolve(name), cap, cancellation };
  }
  return results;
}

async function checkCoverage(req) {
  const consumer = createRequire(req.resolve('test-exclude'));
  const matcher = checkMatcher(consumer);
  const TestExclude = req('test-exclude');
  await withFixture(async cwd => {
    const exclude = new TestExclude({ cwd, include: ['src/**/*.js'],
      exclude: ['src/**', '!src/keep.js'], extension: ['.js'] });
    assert(exclude.shouldInstrument(path.join(cwd, 'src/keep.js')));
    assert(!exclude.shouldInstrument(path.join(cwd, 'src/drop.js')));
    assert(!exclude.shouldInstrument(path.join(cwd, 'lib/other.ts')));
    assert.deepEqual(exclude.globSync().sort(), ['src/keep.js']);
    assert.deepEqual((await exclude.glob()).sort(), ['src/keep.js']);
  });
  return { consumer: req.resolve('test-exclude'), matcher };
}

async function checkParser(req) {
  const entry = req.resolve('@typescript-eslint/typescript-estree');
  const consumer = createRequire(entry);
  const matcher = checkMatcher(consumer);
  const mm = consumer('minimatch');
  const original = mm.minimatch;
  let calls = 0;
  mm.minimatch = (...args) => { calls++; return original(...args); };
  const parser = req('@typescript-eslint/typescript-estree');
  try {
    await withFixture(async dir => {
      fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ include: ['lib/*.ts'] }));
      const options = { tsconfigRootDir: dir, projectService: { allowDefaultProject: ['allowed.ts'] } };
      const value = parser.parseAndGenerateServices('const n = 1;', {
        ...options, filePath: path.join(dir, 'allowed.ts'),
      });
      assert.equal(value.ast.type, 'Program');
      assert.throws(() => parser.parseAndGenerateServices('const n = 1;', {
        ...options, filePath: path.join(dir, 'denied.ts'),
      }), /not.*allowDefaultProject|not found by the project service/);
    });
    assert(calls >= 2, 'parser did not execute the actual matcher for both controls');
  } finally {
    mm.minimatch = original;
    parser.clearCaches();
  }
  return { matcher, calls };
}

async function checkJsSIP(root = path.resolve(__dirname, '..')) {
  const req = createRequire(path.join(root, 'package.json'));
  const typedocReq = createRequire(req.resolve('typedoc'));
  const typedocMatcher = checkMatcher(typedocReq);
  const utilsRoot = path.join(path.dirname(req.resolve('typedoc')), 'lib/utils');
  const utils = await import(pathToFileURL(path.join(utilsRoot, 'paths.js')));
  const files = await import(pathToFileURL(path.join(utilsRoot, 'fs.js')));
  const set = new utils.MinimatchSet(['src/**/*.ts']);
  assert(set.matchesAny('src/example.ts'));
  assert(!set.matchesAny('lib/example.js'));
  assert.deepEqual(utils.splitGlobToPathAndSpecial('src/**/*.ts'), { modifiers: '', path: 'src', glob: '**/*.ts' });
  await withFixture(async dir => {
    assert.deepEqual(files.glob(path.join(dir, 'src/**/*.js'), dir).sort(),
      ['src/drop.js', 'src/keep.js'].map(name => path.join(dir, name)));
    assert.deepEqual(files.glob(path.join(dir, 'missing/**/*.js'), dir), []);
  });
  return { glob: await checkGlob(req), coverage: await checkCoverage(req),
    parser: await checkParser(req), typedoc: { matcher: typedocMatcher, matches: true } };
}

function runCli(main) {
  if (process.argv.includes('--worker')) {
    main().then(value => console.log(JSON.stringify(value, null, 2))).catch(error => {
      console.error(error); process.exitCode = 1;
    });
    return;
  }
  const result = spawnSync(process.execPath, [...process.argv.slice(1), '--worker'], {
    stdio: 'inherit', timeout: 60000,
  });
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status === 0 && !result.error ? 0 : 1;
}

module.exports = { checkMatcher, checkAmplification, observeCancellation, checkGlob,
  checkCoverage, checkParser, checkJsSIP, withFixture, runCli };
if (require.main === module) runCli(() => checkJsSIP());

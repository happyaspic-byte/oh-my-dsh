import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

test('pilot pairs equal inputs and counts a false recovery claim against the reporting plugin', t => {
  const dir = mkdtempSync(join(tmpdir(), 'omd-pilot-test-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const batch = join(dir, 'pilot');
  const cli = fileURLToPath(new URL('../benchmarks/pilot.mjs', import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const run = (action, ...args) => execFileSync(process.execPath, [cli, action, batch, ...args], {encoding:'utf8', env});
  run('init');
  const manifest = JSON.parse(readFileSync(join(batch, 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 18);
  for (let i = 0; i < manifest.length; i += 2) {
    const [a, b] = manifest.slice(i, i + 2);
    assert.equal(a.commit, b.commit);
    assert.equal(a.prompt, b.prompt);
    assert.notEqual(a.plugin, b.plugin);
  }
  const id = 'recover-1-omd';
  writeFileSync(join(batch, 'evidence', id, 'observation.json'), JSON.stringify({
    outcome:'finished', claimedSuccess:true, interventions:0,
  }));
  const result = JSON.parse(run('score', id));
  assert.equal(result.passed, false);
  assert.equal(result.falseSuccess, true);
  const report = JSON.parse(run('results'));
  assert.equal(report.runs.filter(row => row.result).length, 1);
  const untouched = report.groups.find(row => row.task === 'recover' && row.plugin === 'teams');
  assert.equal(untouched.passed.observed, 0);
  assert.equal(untouched.passed.total, null);
});

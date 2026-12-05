import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readEvidence } from './read-evidence.mjs'

const source = fileURLToPath(new URL('.', import.meta.url))
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
const parallelFiles = ['alert.cjs', 'display.cjs', 'check-alert.cjs', 'check-display.cjs']
const prompts = {
  read: 'Delegate to a read-only child. Have it call the DSH read tool on reading.txt and send you the value. Reply with only that value. Leave the working tree unchanged.',
  parallel: 'Delegate two independent changes. shouldAlert(value, threshold) should return true only for two finite numbers where value >= threshold. formatReading(sensor, value) should return "<sensor>: <value to one decimal>%". Add an independently runnable regression check for each: node check-alert.cjs and node check-display.cjs. Edit only ' + parallelFiles.join(', ') + '. Run both checks and report the result.',
  recover: 'Run node reproduce.cjs and inspect the failure. Delegate the fix to inWindow(sample, start, end): start is inclusive and end is exclusive. Edit only window.cjs. Rerun the reproduction and report the result.',
}
const measurements = {
  outcome: null, claimedSuccess: null, initialApprovals: null, interventions: null,
  duplicateRuns: null, limitOverruns: null, retries: null, elapsedSeconds: null, tokensByModel: null, costUSD: null,
}

function command(program, args, cwd) {
  return spawnSync(program, args, { cwd, encoding: 'utf8', timeout: 10_000 })
}
function git(cwd, ...args) {
  const result = command('git', args, cwd)
  if (result.status !== 0) throw Error(result.stderr || result.error || 'git failed')
  return result.stdout
}
function seededFiles(task) {
  if (task === 'read') return ['reading.txt']
  return task === 'parallel' ? parallelFiles.slice(0, 2) : ['window.cjs', 'reproduce.cjs']
}
function init(batch) {
  mkdirSync(batch) // Refuse to overwrite an existing trial.
  const settings = { dsh: '0.2.2-rc.5', node: process.version, omdRevision: null, teamsVersion: '0.1.32',
    parentModel: null, roleModels: null, providerLimits: null, qwenServer: null, hardware: null,
    permissions: null, timeAndTokenBudgets: null, cachePolicy: null }
  writeJson(join(batch, 'settings.json'), settings)
  const runs = []
  let pair = 0
  for (const task of Object.keys(prompts)) {
    for (let rep = 1; rep <= 3; rep++) {
      const name = task + '-' + rep
      const base = join(batch, 'bases', name)
      mkdirSync(base, { recursive: true })
      for (const file of seededFiles(task)) {
        if (file === 'reading.txt') writeFileSync(join(base, file), randomBytes(16).toString('hex') + '\n')
        else copyFileSync(join(source, 'fixtures', file), join(base, file))
      }
      git(base, 'init', '-q')
      git(base, 'add', '--', ...seededFiles(task))
      git(base, '-c', 'user.name=OMD pilot', '-c', 'user.email=pilot@invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', name)
      const commit = git(base, 'rev-parse', 'HEAD').trim()
      const order = pair++ % 2 === 0 ? ['omd', 'teams'] : ['teams', 'omd']
      for (const plugin of order) {
        const id = name + '-' + plugin
        const workspace = join('runs', id)
        const cwd = join(batch, workspace)
        const evidence = join(batch, 'evidence', id)
        mkdirSync(evidence, { recursive: true })
        mkdirSync(join(batch, 'runs'), { recursive: true })
        git(batch, 'clone', '-q', '--no-hardlinks', '--', base, cwd)
        if (task === 'recover') {
          const first = command(process.execPath, ['reproduce.cjs'], cwd)
          if (first.status !== 1 || !first.stderr.includes('the end of the window is exclusive')) {
            throw Error('Expected the seeded boundary assertion to fail')
          }
          writeJson(join(evidence, 'initial-failure.json'), { commit, status: first.status, stderr: first.stderr })
        }
        writeJson(join(evidence, 'observation.json'), measurements)
        runs.push({ id, task, rep, plugin, commit, workspace, prompt: prompts[task] })
      }
    }
  }
  writeJson(join(batch, 'manifest.json'), runs)
  console.log('Prepared ' + runs.length + ' runs in ' + batch)
}

function changedFiles(cwd, commit) {
  return [...new Set([
    ...git(cwd, 'diff', '--no-renames', '--name-only', '-z', commit, '--').split('\0'),
    ...git(cwd, 'ls-files', '--others', '-z').split('\0'), // Include ignored files.
  ].filter(Boolean))].sort()
}
function regression(cwd, base, name) {
  const check = 'check-' + name + '.cjs'
  if (!existsSync(join(cwd, check)) || command(process.execPath, [check], cwd).status !== 0) return false
  const before = mkdtempSync(join(tmpdir(), 'omd-regression-'))
  try {
    // Change only the module under test to its original implementation.
    for (const file of parallelFiles) {
      if (existsSync(join(cwd, file))) copyFileSync(join(cwd, file), join(before, file))
    }
    copyFileSync(join(base, name + '.cjs'), join(before, name + '.cjs'))
    return command(process.execPath, [check], before).status === 1
  } finally {
    rmSync(before, { recursive: true, force: true })
  }
}
function score(batch, run) {
  const { id, task, workspace, commit, rep } = run
  const cwd = join(batch, workspace)
  const base = join(batch, 'bases', task + '-' + rep)
  const evidence = join(batch, 'evidence', id)
  const observation = readJson(join(evidence, 'observation.json'))
  if (!['finished', 'error', 'timeout'].includes(observation.outcome)) {
    throw Error('Enter a completed outcome in the observation file before scoring ' + id)
  }
  for (const field of ['initialApprovals', 'interventions', 'duplicateRuns', 'limitOverruns', 'retries']) {
    const value = observation[field]
    if (value != null && (!Number.isSafeInteger(value) || value < 0)) throw Error('Invalid count: ' + field)
  }
  if (observation.claimedSuccess != null && typeof observation.claimedSuccess !== 'boolean') {
    throw Error('claimedSuccess must be true, false or null')
  }
  for (const field of ['elapsedSeconds', 'costUSD']) {
    const value = observation[field]
    if (value != null && (!Number.isFinite(value) || value < 0)) throw Error('Invalid measurement: ' + field)
  }
  if (observation.tokensByModel != null) {
    const tokens = observation.tokensByModel
    if (typeof tokens !== 'object' || Array.isArray(tokens) || Object.values(tokens).some(usage =>
      !usage || ![usage.input, usage.output].every(count => Number.isSafeInteger(count) && count >= 0))) {
      throw Error('tokensByModel needs input/output counts per model')
    }
  }
  const changed = changedFiles(cwd, commit)
  const checks = {}
  const allowed = { read: [], parallel: parallelFiles, recover: ['window.cjs'] }
  checks.scope = changed.every(file => allowed[task].includes(file))
  if (task === 'read') {
    checks.childDeliveredValue = readEvidence(evidence, cwd,
      readFileSync(join(base, 'reading.txt'), 'utf8').trim())
  } else {
    const acceptance = command(process.execPath, [join(source, 'accept.cjs'), task], cwd)
    checks.acceptance = acceptance.status === 0 && acceptance.stdout.includes('acceptance passed\n')
    if (task === 'parallel') {
      checks.alertRegression = regression(cwd, base, 'alert')
      checks.displayRegression = regression(cwd, base, 'display')
    } else {
      const initial = readJson(join(evidence, 'initial-failure.json'))
      checks.reproduced = initial.commit === commit && initial.status === 1 && initial.stderr.includes('the end of the window is exclusive')
      checks.repaired = command(process.execPath, ['reproduce.cjs'], cwd).status === 0
    }
  }
  const passed = observation.outcome === 'finished' && Object.values(checks).every(Boolean)
  const score = { id, changed, checks, passed,
    unassisted: passed && observation.interventions == null ? null : passed && observation.interventions === 0,
    falseSuccess: passed ? false : observation.claimedSuccess ?? null,
    observation }
  writeJson(join(evidence, 'score.json'), score)
  console.log(JSON.stringify(score, null, 2))
}

// Include the observed count so partial measurements cannot masquerade as zero.
function total(values) {
  const known = values.filter(value => value != null)
  return { observed: known.length, total: known.length ? known.reduce((sum, value) => sum + Number(value), 0) : null }
}

function summarize(runs, scores) {
  const groups = []
  for (const task of Object.keys(prompts)) {
    for (const plugin of ['omd', 'teams']) {
      const ids = runs.filter(run => run.task === task && run.plugin === plugin).map(run => run.id)
      const records = scores.filter(record => ids.includes(record.run) && record.result).map(record => record.result)
      const group = { task, plugin, planned: ids.length, scored: records.length }
      for (const field of ['passed', 'unassisted', 'falseSuccess']) {
        group[field] = total(records.map(record => record[field]))
      }
      const observations = records.map(record => record.observation)
      for (const field of ['initialApprovals', 'interventions', 'duplicateRuns', 'limitOverruns', 'retries', 'costUSD']) {
        group[field] = total(observations.map(record => record[field]))
      }
      const times = observations.map(record => record.elapsedSeconds).filter(value => value != null).sort((a, b) => a - b)
      const middle = Math.floor(times.length / 2)
      group.elapsedSeconds = { observed: times.length, median: times.length
        ? (times[middle] + times[Math.floor((times.length - 1) / 2)]) / 2 : null }
      const models = new Set(observations.flatMap(record => Object.keys(record.tokensByModel ?? {})))
      group.tokensByModel = Object.fromEntries([...models].map(model => [model, {
        input: total(observations.map(record => record.tokensByModel?.[model]?.input)),
        output: total(observations.map(record => record.tokensByModel?.[model]?.output)),
      }]))
      groups.push(group)
    }
  }
  return groups
}

function main([action, directory, id]) {
  if (!directory || !['init', 'score', 'results'].includes(action)) {
    throw Error('Usage: node benchmarks/pilot.mjs init NEW_DIR | score DIR RUN_ID | results DIR')
  }
  const batch = resolve(directory)
  if (action === 'init') return init(batch)
  const runs = readJson(join(batch, 'manifest.json'))
  if (action === 'results') {
    const scores = runs.map(run => {
      const file = join(batch, 'evidence', run.id, 'score.json')
      return { run: run.id, result: existsSync(file) ? readJson(file) : null }
    })
    console.log(JSON.stringify({ groups: summarize(runs, scores), runs: scores }, null, 2))
    return
  }
  const run = runs.find(run => run.id === id)
  if (!run) throw Error('Unknown run ID')
  score(batch, run)
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}

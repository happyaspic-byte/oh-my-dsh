import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const CATEGORIES = Object.freeze(['quick','deep','ultrabrain','architect','explore','research','visual-engineering','writing','review','test','forensics','synthesize']);
export const KINDS = Object.freeze(['read','write','verify']);
export const EFFORTS = Object.freeze(['off','low','medium','high','max']);
export function rootDir(env = process.env) { return join(env.DSH_HOME || join(homedir(), '.dsh'), 'oh-my-dsh'); }
export function configPath(env = process.env) { return join(rootDir(env), 'config.json'); }
function fail(message) { throw new Error(message); }
function integer(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${name} must be an integer ${min}..${max}`);
  return value;
}
function object(v, name) { if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${name} must be an object`); return v; }
function exactKeys(v, keys, name) { for (const k of Object.keys(v)) if (!keys.includes(k)) fail(`${name}: unknown field ${k}`); }
function text(v, name) { if (typeof v !== 'string' || !v.trim() || v.length > 200 || /[\x00-\x1f\x7f]/.test(v)) fail(`${name} must be a non-empty string (max 200 chars)`); return v.trim(); }
export function validateConfig(input = {}) {
  object(input, 'config'); exactKeys(input, ['maxParallel','maxAttempts','providerLimits','modelLimits','models','routes'], 'config');
  const out = {maxParallel: integer(input.maxParallel ?? 2,'maxParallel',1,8), maxAttempts: integer(input.maxAttempts ?? 2,'maxAttempts',1,4), providerLimits: {}, modelLimits: {}, routes: {}};
  const limits = object(input.providerLimits ?? {}, 'providerLimits');
  out.providerLimits = Object.fromEntries(Object.entries(limits).map(([provider,n]) => [text(provider,'provider'),integer(n,`providerLimits.${provider}`,1,8)]));
  const modelLimits = object(input.modelLimits ?? {}, 'modelLimits');
  out.modelLimits = Object.fromEntries(Object.entries(modelLimits).map(([provider, models]) => {
    const name = text(provider, 'provider');
    const entries = Object.entries(object(models, `modelLimits.${name}`));
    return [name, Object.fromEntries(entries.map(([model, limit]) => [
      text(model, 'model'), integer(limit, `modelLimits.${name}.${model}`, 1, 8),
    ]))];
  }));
  if (input.models !== undefined) {
    const entries = Object.entries(object(input.models, 'models'));
    out.models = Object.fromEntries(entries.map(([name, model]) => {
      if (text(name, 'model alias') !== name) fail('model alias must not have surrounding whitespace');
      return [name, text(model, 'model ID for ' + name)];
    }));
  }
  const routes = object(input.routes ?? {}, 'routes');
  for (const [category,chain] of Object.entries(routes)) {
    if (!CATEGORIES.includes(category)) fail(`unknown category: ${category}`);
    if (!Array.isArray(chain) || chain.length < 1 || chain.length > 4) fail(`${category} route must contain 1..4 entries`);
    const seen = new Set();
    out.routes[category] = chain.map((entry,i) => {
      const label = category + '[' + i + ']';
      object(entry,label);
      let route;
      if (Object.hasOwn(entry,'use')) {
        exactKeys(entry,['use','effort'],label);
        const alias = text(entry.use,'model alias');
        if (!out.models || !Object.hasOwn(out.models, alias)) fail('unknown model alias: ' + alias);
        route = {use:alias};
      } else {
        exactKeys(entry,['provider','model','effort'],label);
        route = {provider:text(entry.provider,'provider'), model:text(entry.model,'model')};
      }
      if (entry.effort !== undefined) {
        if (!EFFORTS.includes(entry.effort)) fail('unsupported configured effort: ' + entry.effort);
        route.effort = entry.effort;
      }
      const key = JSON.stringify(route);
      if (seen.has(key)) fail('duplicate route for ' + category);
      seen.add(key);
      return route;
    });
  }
  return out;
}
function revisionOf(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

export function loadConfigDocument(path = configPath()) {
  let contents;
  try {
    contents = readFileSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') {
      if (lstatSync(path, {throwIfNoEntry:false})?.isSymbolicLink()) {
        throw new Error('OMD config link points to a missing file: ' + path, {cause:error});
      }
      return {config:validateConfig(), revision:null};
    }
    throw error;
  }
  try {
    return {config:validateConfig(JSON.parse(contents)), revision:revisionOf(contents)};
  } catch (error) {
    throw new Error('OMD config ' + path + ': ' + error.message, {cause:error});
  }
}

export function loadConfig(path = configPath()) {
  return loadConfigDocument(path).config;
}

// The settings service's synchronous read/check/rename serializes saves by its Web clients.
export function saveConfigDocument(input, expectedRevision, path = configPath()) {
  const config = validateConfig(input);
  const current = loadConfigDocument(path);
  if (current.revision !== expectedRevision) {
    const error = new Error('OMD settings changed; reload before saving');
    error.code = 'OMD_CONFIG_CONFLICT';
    throw error;
  }
  const contents = JSON.stringify(config, null, 2) + '\n';
  const revision = revisionOf(contents);
  if (current.revision !== revision) {
    // A user's config.json may link to their dotfiles. Replace the target
    // atomically in its own directory so future edits still share that file.
    const target = current.revision === null ? path : realpathSync(path);
    mkdirSync(dirname(target), {recursive:true, mode:0o700});
    const tmp = target + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(tmp, contents, {flag:'wx', mode:0o600});
      renameSync(tmp,target);
    } finally {
      rmSync(tmp, {force:true});
    }
  }
  return {config,revision};
}

export function configuredRoutesFor(config, category) {
  if (!CATEGORIES.includes(category)) fail('unknown category: ' + category);
  return (config.routes[category] ?? [{inherit:true}]).map(route => ({...route}));
}

export function routesFor(config, category, allowedRoutes) {
  const chain = configuredRoutesFor(config,category);
  if (!chain.some(route => Object.hasOwn(route, 'use'))) return chain;

  const allowed = typeof allowedRoutes === 'function' ? allowedRoutes() : allowedRoutes;
  if (!Array.isArray(allowed)) fail('Named models require the current DSH session model-selection policy');
  const resolved = chain.map(route => {
    if (!Object.hasOwn(route, 'use')) return route;
    const model = config.models[route.use];
    const matches = allowed.filter(item => item.model === model);
    if (!matches.length) fail('Model "' + model + '" is unavailable for delegation in this session; check Plugins → Subagent → Model selection.');
    if (matches.length > 1) fail('Model "' + model + '" matches several allowed providers; select an explicit provider/model in OMD settings.');
    const {provider} = matches[0];
    return {provider,model,...(route.effort !== undefined && {effort:route.effort})};
  });
  // A saved alias and a provider-qualified fallback may now refer to the same model.
  // Keep the first choice and preserve the order of distinct fallbacks.
  const seen = new Set();
  return resolved.filter(({provider,model,effort}) => {
    const key = JSON.stringify([provider,model,effort]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

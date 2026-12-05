import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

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
  object(input, 'config'); exactKeys(input, ['maxParallel','maxAttempts','providerLimits','modelLimits','routes'], 'config');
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
  const routes = object(input.routes ?? {}, 'routes');
  for (const [category,chain] of Object.entries(routes)) {
    if (!CATEGORIES.includes(category)) fail(`unknown category: ${category}`);
    if (!Array.isArray(chain) || chain.length < 1 || chain.length > 4) fail(`${category} route must contain 1..4 entries`);
    const seen = new Set();
    out.routes[category] = chain.map((entry,i) => {
      object(entry,`${category}[${i}]`); exactKeys(entry,['provider','model','effort'],`${category}[${i}]`);
      const provider = text(entry.provider,'provider'), model = text(entry.model,'model');
      if (entry.effort !== undefined && !EFFORTS.includes(entry.effort)) fail(`unsupported configured effort: ${entry.effort}`);
      const key = JSON.stringify([provider,model,entry.effort ?? null]); if (seen.has(key)) fail(`duplicate route for ${category}`); seen.add(key);
      return {provider,model,...(entry.effort===undefined?{}:{effort:entry.effort})};
    });
  }
  return out;
}
export function loadConfig(path = configPath()) {
  try { return validateConfig(JSON.parse(readFileSync(path,'utf8'))); }
  catch (err) { if (err.code === 'ENOENT') return validateConfig(); throw new Error(`OMD config ${path}: ${err.message}`); }
}
export function routesFor(config, category) {
  if (!CATEGORIES.includes(category)) fail(`unknown category: ${category}`);
  return (config.routes[category] ?? [{inherit: true}]).map(r => ({...r}));
}

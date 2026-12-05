import { CATEGORIES, loadConfigDocument, saveConfigDocument, validateConfig } from './config.js';

function snapshot({config, revision}) {
  return {revision, categories:CATEGORIES, routes:config.routes, models:config.models ?? {}};
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function matches(route, choice) {
  return Object.hasOwn(choice, 'use')
    ? route.use === choice.use
    : route.provider === choice.provider && route.model === choice.model;
}

// The page edits the primary route. A promoted fallback retains its own effort;
// a newly selected model must use its own default effort.
function setPrimary(config, category, choice) {
  if (!CATEGORIES.includes(category)) throw new Error('Unknown OMD category: ' + category);
  if (choice === null) {
    if (!Object.hasOwn(config.routes, category)) return false;
    delete config.routes[category];
    return true;
  }
  if (!record(choice)) throw new Error('Select a model or an existing model alias');
  const fields = Object.keys(choice);
  const alias = fields.length === 1 && Object.hasOwn(choice, 'use');
  const concrete = fields.length === 2 && Object.hasOwn(choice, 'provider') && Object.hasOwn(choice, 'model');
  if (!alias && !concrete) throw new Error('Select a provider/model pair or an existing model alias');
  const chain = config.routes[category] ?? [];
  if (chain.length && matches(chain[0], choice)) return false;
  const fallback = chain.slice(1);
  const index = fallback.findIndex(route => matches(route, choice));
  const primary = index < 0 ? choice : fallback.splice(index, 1)[0];
  config.routes[category] = [primary, ...fallback];
  return true;
}

function json(data, status = 200) {
  return Response.json(data, {status, headers:{'cache-control':'no-store'}});
}

async function modelSettings(request) {
  if (request.method === 'GET') return json(snapshot(loadConfigDocument()));
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json({error:'Expected an application/json request'}, 415);
  }
  const body = await request.json().catch(() => null);
  if (!record(body) || Object.keys(body).some(key => !['revision','changes'].includes(key)) ||
      !(body.revision === null || typeof body.revision === 'string' && /^[a-f0-9]{64}$/.test(body.revision)) ||
      !record(body.changes)) {
    return json({error:'Expected a settings revision and category changes'}, 400);
  }
  const doc = loadConfigDocument();
  if (doc.revision !== body.revision) return json({error:'Model settings changed. Reload them before saving.'}, 409);

  const config = doc.config;
  let changed = false;
  try {
    for (const [category, choice] of Object.entries(body.changes)) {
      if (setPrimary(config, category, choice)) changed = true;
    }
    if (!changed) return json(snapshot(doc));
    validateConfig(config);
  } catch (error) {
    return json({error:error.message}, 400);
  }
  return json(snapshot(saveConfigDocument(config, doc.revision)));
}

export function registerModelSettings(ctx) {
  // Connection applies its authentication and Host/Origin checks. Its exact
  // Fetch registry only dispatches to this callback for an admitted owner.
  ctx.connection.fetch.register({
    path:'/api/omd/model-settings',
    methods:['GET','POST'],
    requestBody:'buffered',
    async fetch(request) {
      try {
        return await modelSettings(request);
      } catch (error) {
        if (error.code === 'OMD_CONFIG_CONFLICT') return json({error:'Model settings changed. Reload them before saving.'}, 409);
        return json({error:'Cannot read or save the OMD config.json. Check its format and file permissions.'}, 500);
      }
    },
  });
}

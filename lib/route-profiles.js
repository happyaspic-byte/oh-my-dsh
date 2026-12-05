// DSH 0.2.2-rc.5's tool-subagent folds the first policy event in the session log.
// Its projection is host-only and omitted from client-visible projection snapshots.
export function allowedModelRoutes(agent, getParentRoute) {
  const event = agent.session.snapshotEvents().find(row => row.type === 'subagent/model-selection-policy');
  if (!event) {
    const parent = getParentRoute(agent);
    return parent?.provider && parent.model ? [{provider:parent.provider, model:parent.model}] : [];
  }
  const routes = event.data?.allowedModels;
  if (!Array.isArray(routes) || !routes.length ||
      routes.some(route => !route || typeof route.provider !== 'string' || !route.provider ||
        typeof route.model !== 'string' || !route.model)) {
    throw new Error('Invalid DSH session model-selection policy');
  }
  const keys = routes.map(({provider,model}) => JSON.stringify([provider,model]));
  if (new Set(keys).size !== keys.length) throw new Error('Invalid DSH session model-selection policy: duplicate route');
  return routes.map(({provider,model}) => ({provider,model}));
}

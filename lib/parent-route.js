// Resolve from the same DSH installation that owns the delegating parent.
export function importHostModule(ctx, specifier) {
  const loader = ctx.loader;
  const base = loader?.config?.bareModuleBaseUrl ?? loader?.ctx?.baseUrl ?? loader?.config?.baseUrl;
  if (!base || typeof loader?.internal?.import !== 'function') {
    throw new Error('OMD: host module loader unavailable');
  }
  return loader.internal.import(specifier, base, {});
}

export async function loadParentRoute(ctx) {
  const {parentAgentOptionsForDelegation} = await importHostModule(ctx, '@deepseek-ai/dsh-subagent');
  return agent => {
    const {provider, model} = parentAgentOptionsForDelegation(agent);
    return {provider, model};
  };
}

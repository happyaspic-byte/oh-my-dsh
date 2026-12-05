import {installLifecycle} from './lifecycle.js';
import {loadParentRoute} from './parent-route.js';

export const name = 'omd-native-lifecycle';
export const inject = ['agents', 'loader', 'sessionProjections', 'subagents', 'tools'];

export async function apply(ctx) {
  installLifecycle(ctx, await loadParentRoute(ctx));
}

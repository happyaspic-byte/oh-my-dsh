import {planningRequestStatus} from './dag-request.js';
import {status} from './graph.js';
import {withRecoveryStatus} from './recovery.js';

const beforePlan = {
  queued:'planning',
  'awaiting-plan':'planning',
  failed:'planning-failed',
  interrupted:'planning-interrupted',
  'finished-without-plan':'finished-without-plan',
};

export function sessionGraphStatus(graph, parent, ctx, options) {
  const summary = withRecoveryStatus(status(graph, options), graph, parent, ctx);
  const request = planningRequestStatus(parent.id, parent.session, graph);
  if (!request) return summary;
  // An earlier graph owns its lanes and verification. A new request has neither
  // until its own init commits; the two may coexist while it is being planned.
  if (graph) return {...summary, request};
  return {status:beforePlan[request.state], nodes:[], request};
}

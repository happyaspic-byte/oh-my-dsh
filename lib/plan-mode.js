// DSH commits the selected mode at an accepted step boundary. A pending change
// does not change what the current step can do.
export function assertOutsidePlanMode(ctx, agent) {
  const {plan} = ctx.sessionProjections.snapshot(agent.session, ['plan']).values;
  if (plan?.active) {
    throw new Error('OMD: plan mode is active. Submit the plan with exit_plan_mode before changing the graph or dispatching implementation.');
  }
}

// A native DSH client chunk, loaded only when the session's graph view opens.
window.__ModuleLoader__.load({
  id: '@happyaspic-byte/oh-my-dsh',
  chunk: 'client.graph.js',
  factory(require) {
    const {createElement:h, useEffect, useId, useMemo, useRef, useState} = require('react');

    function useGraph(sessionId, watchReset) {
      const [state, setState] = useState({graph:null, checked:null, error:null, checking:false});
      const request = useRef(null);
      useEffect(() => {
        let closed = false, timer, controller;
        async function load(check = false) {
          clearTimeout(timer);
          controller?.abort();
          if (closed || document.hidden) return;
          const pending = new AbortController();
          controller = pending;
          let poll = true;
          setState(old => ({...old, checking:check}));
          try {
            const params = new URLSearchParams({sessionId});
            if (check) params.set('checkRevision', '1');
            const response = await fetch('api/omd/graph?' + params, {cache:'no-store', signal:pending.signal});
            if (!response.ok) throw Object.assign(new Error('HTTP ' + response.status), {status:response.status});
            const graph = await response.json();
            if (graph.sessionId !== sessionId || !Array.isArray(graph.nodes)) throw new Error('Unexpected graph response');
            if (closed || pending.signal.aborted) return;
            poll = graph.available !== false;
            // A worktree check is a dated observation. A later passive read can
            // show a new live execution phase even when the ledger version matches.
            setState(old => ({
              graph, checking:false, error:null,
              checked:check && graph.nodes.length ? {at:Date.now(), status:graph.status, version:graph.graphVersion}
                : graph.nodes.length && old.checked?.version === graph.graphVersion ? old.checked : null,
            }));
          } catch (error) {
            if (closed || pending.signal.aborted) return;
            const unavailable = [401,403,404].includes(error.status);
            setState(old => ({graph:unavailable ? null : old.graph, checked:unavailable ? null : old.checked,
              checking:false, error:unavailable ? 'graphUnavailable' : 'graphError'}));
          } finally {
            if (!closed && !pending.signal.aborted && poll) timer = setTimeout(load, 4000);
          }
        }
        request.current = load;
        const onVisibility = () => { load(); };
        const stopReset = watchReset(() => {
          setState({graph:null, checked:null, error:null, checking:false});
          load();
        });
        document.addEventListener('visibilitychange', onVisibility);
        load();
        return () => {
          closed = true;
          clearTimeout(timer);
          controller?.abort();
          request.current = null;
          stopReset();
          document.removeEventListener('visibilitychange', onVisibility);
        };
      }, [sessionId, watchReset]);
      return {...state, refresh:check => request.current?.(check)};
    }

    const styles = `
      .omd-graph {--og-accent:var(--dsw-alias-brand-primary,#5065d6);--og-line:var(--dsw-alias-border-l4,#bcc5d2);
        --og-muted:var(--dsw-alias-label-secondary,#637184);--og-ink:var(--dsw-alias-label-primary,CanvasText);
        --og-paper:var(--dsw-alias-bg-base,Canvas);color:var(--og-ink);width:100%;min-width:0;box-sizing:border-box;
        padding:clamp(10px,2vw,24px);container-type:inline-size;font:inherit}
      .omd-graph * {box-sizing:border-box}
      .omd-graph h2,.omd-graph h3,.omd-graph p,.omd-graph dl,.omd-graph dd {margin:0}
      .omd-graph h2 {font-size:clamp(17px,2vw,21px);line-height:1.3;overflow-wrap:anywhere}
      .omd-graph h3 {font-size:15px;line-height:1.4;overflow-wrap:anywhere}
      .omd-graph-head,.omd-graph-summary {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .omd-graph-head {justify-content:space-between;margin-bottom:8px}
      .omd-graph-head h2 {flex:1 1 15em}
      .omd-graph-summary,.omd-graph-note {color:var(--og-muted);font-size:12px;line-height:1.5}
      .omd-graph button {font:inherit;cursor:pointer;color:inherit}
      .omd-graph button:focus-visible,.omd-graph [tabindex]:focus-visible {outline:2px solid var(--og-accent);outline-offset:2px}
      .omd-graph button:disabled {cursor:wait;opacity:.6}
      .omd-graph-action,.omd-graph-chip {border:1px solid var(--og-line);border-radius:6px;padding:5px 9px;background:var(--og-paper);font-size:12px!important}
      .omd-graph .omd-graph-badge {display:inline-flex;align-items:center;gap:5px;font-size:11px;line-height:15px;
        color:var(--og-muted);font-weight:600;max-width:100%;white-space:nowrap;overflow:hidden}
      .omd-graph-badge:before {content:"";width:7px;height:7px;flex:none;border-radius:50%;background:currentColor}
      .omd-graph [data-tone="active"] {color:var(--og-accent)}
      .omd-graph [data-tone="warn"] {color:var(--dsw-alias-state-warning-primary,#986600)}
      .omd-graph [data-tone="error"],.omd-graph [role="alert"] {color:var(--dsw-alias-state-error-primary,#b54b50)}
      .omd-graph [data-tone="pass"] {color:var(--dsw-alias-state-success-primary,#288269)}
      .omd-graph .omd-graph-work {display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:12px;align-items:start;margin-top:12px}
      .omd-graph-canvas {border:1px solid var(--og-line);border-radius:9px;overflow:auto;max-height:68vh;min-height:130px;
        background-image:radial-gradient(color-mix(in srgb,var(--og-line) 65%,transparent) .8px,transparent .8px);background-size:14px 14px}
      .omd-graph-board {position:relative;margin:6px auto}
      .omd-graph-board svg {position:absolute;inset:0;pointer-events:none;overflow:visible}
      .omd-graph-edge {fill:none;stroke:var(--og-muted);stroke-width:1.3}
      .omd-graph-edge[data-related="true"] {stroke:var(--og-accent);stroke-width:2}
      .omd-graph-node {position:absolute;display:flex;flex-direction:column;justify-content:center;align-items:start;gap:3px;
        text-align:start;border:1px solid var(--og-line);border-radius:8px;padding:7px 10px;background:var(--og-paper)}
      .omd-graph-node[aria-pressed="true"] {border:2px solid var(--og-accent);padding:6px 9px}
      .omd-graph-node:hover,.omd-graph-chip:hover {border-color:var(--og-accent)}
      .omd-graph-node b,.omd-graph-node small {display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;line-height:1.3}
      .omd-graph-node b {font-size:13px}.omd-graph-node small {color:var(--og-muted);font-size:11px}
      .omd-graph-detail {border:1px solid var(--og-line);border-radius:9px;padding:14px;min-width:0}
      .omd-graph-detail p {margin-top:5px;font-size:13px;line-height:1.5;overflow-wrap:anywhere;white-space:pre-wrap}
      .omd-graph-detail dl {display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 12px;margin-top:14px;font-size:12px;line-height:1.45}
      .omd-graph-detail dt {color:var(--og-muted)}.omd-graph-detail dd {overflow-wrap:anywhere;white-space:pre-wrap}
      .omd-graph-chip {margin:0 4px 3px 0;max-width:100%;white-space:normal;overflow-wrap:anywhere}
      .omd-graph-detail details {margin-top:12px;font-size:12px;overflow-wrap:anywhere}
      .omd-graph-detail summary {cursor:pointer}.omd-graph-detail code {font-size:12px}
      .omd-graph-empty {display:grid;gap:8px;justify-items:start;padding:16px 0}
      .omd-graph-request {border-inline-start:3px solid var(--og-line);padding:4px 12px;margin:12px 0}
      .omd-graph-request h3 {font-size:14px}.omd-graph-request p {margin-top:4px;overflow-wrap:anywhere;font-size:13px}
      .omd-graph-request[data-tone="active"] {border-color:var(--og-accent)}
      .omd-graph-request p {color:var(--og-ink)}.omd-graph-request .omd-graph-note {font-size:12px;color:var(--og-muted)}
      @container (max-width:650px) {.omd-graph .omd-graph-work {grid-template-columns:minmax(0,1fr)}.omd-graph-canvas {max-height:46vh}}
    `;

    const reason = (t, code) => {
      const key = 'g-' + code;
      const label = t(key);
      return label && label !== key ? label : code;
    };
    function nodeState(node) {
      if (node.state === 'reported' && node.verify && node.verification) return node.verification.reason;
      return node.reconciliation?.state || node.execution || node.state;
    }
    function tone(state) {
      if (state === 'verified' || state === 'command-passed') return 'pass';
      if (['failed','cancelled','needs-attention','revision-stale-or-unavailable','wrong-working-directory'].includes(state)) return 'error';
      if (['needs-reconciliation','unconfirmed','awaiting-revision-check'].includes(state)) return 'warn';
      if (['running','dispatching','reserved'].includes(state)) return 'active';
      return 'neutral';
    }
    function badge(t, state) {
      return h('span', {className:'omd-graph-badge', 'data-tone':tone(state)}, reason(t,state));
    }
    function routeLabel(t, node) {
      const route = node.effectiveRoute?.model ? node.effectiveRoute : node.route;
      if (route?.inherit) return t('graphSession');
      if (route?.use) return route.use;
      if (!route?.model) return t('graphNoModel');
      return [route.provider, route.model].filter(Boolean).join(' / ');
    }

    function Diagram({t, layout, graph, selected, select}) {
      const marker = useId().replace(/[^\w-]/g, '') + '-omd-arrow';
      const byId = new Map(graph.nodes.map(node => [node.id, node]));
      const related = edge => edge.from === selected || edge.to === selected;
      return h('div', {className:'omd-graph-canvas',role:'region','aria-label':t('graphDiagram'),tabIndex:0},
        h('div', {className:'omd-graph-board',style:{width:layout.width,height:layout.height}},
          h('svg', {width:layout.width,height:layout.height,'aria-hidden':true},
            h('defs', null, ...['normal','selected'].map(kind => h('marker', {key:kind,id:marker+'-'+kind,
              viewBox:'0 0 8 8',refX:7,refY:4,markerWidth:6,markerHeight:6,orient:'auto'},
              h('path', {d:'M0 0 L8 4 L0 8 z',fill:kind === 'normal' ? 'var(--og-muted)' : 'var(--og-accent)'})))),
            ...[...layout.edges].sort((a,b) => Number(related(a)) - Number(related(b))).map(edge => h('path', {
              key:edge.from+'>'+edge.to, d:edge.path, className:'omd-graph-edge', 'data-omd-edge-from':edge.from,
              'data-omd-edge-to':edge.to, 'data-related':related(edge), markerEnd:'url(#'+marker+'-'+(related(edge)?'selected':'normal')+')',
            }))),
          ...layout.nodes.map(box => {
            const n = byId.get(box.id);
            return h('button', {type:'button',key:n.id,className:'omd-graph-node','data-omd-node':n.id,
              'aria-pressed':selected === n.id, onClick:() => select(n.id),title:n.id+' · '+n.task,
              style:{left:box.x,top:box.y,width:box.width,height:box.height}},
              badge(t,nodeState(n)), h('b', null, n.id), h('small', null, n.task), h('small', null, routeLabel(t,n)));
          })));
    }

    function Detail({t, node, nodes, select}) {
      const fields = [];
      function field(key, value) {
        if (value === undefined || value === null || value === '') return;
        fields.push(h('dt', {key:key+'-k'}, t(key)), h('dd', {key}, value));
      }
      function links(key, ids) {
        if (ids?.length) field(key, ids.map(id => h('button', {type:'button',key:id,className:'omd-graph-chip',
          onClick:() => select(id)}, id)));
      }
      field('graphStatus', badge(t,node.reconciliation?.state || node.execution || node.state));
      field('graphKind', [reason(t,node.kind), t(node.category)].join(' · '));
      field('graphModel', routeLabel(t,node));
      field('graphAttempt', node.attempts);
      links('graphDepends', node.deps);
      links('graphNext', nodes.filter(n => n.deps?.includes(node.id)).map(n => n.id));
      field('graphScope', node.writeScopes?.join(', '));
      if (node.reconciliation || node.failure) field('graphReason', reason(t,node.reconciliation?.reason || node.failure));
      if (node.verification) {
        field('graphVerify', reason(t,node.verification.reason));
        const command = node.verify?.command ?? node.verification.evidence?.command;
        if (command) field('graphCommand', h('code', null, command));
        field('graphDirectory', node.verify?.cwd);
        field('graphExit', node.verification.evidence?.exitCode);
      }
      return h('aside', {className:'omd-graph-detail','aria-label':t('graphDetail'),'data-omd-graph-detail':node.id},
        h('h3', null, node.id), h('p', null, node.task), h('dl', null, ...fields),
        typeof node.evidence === 'string' && node.evidence && h('details', {key:node.id},
          h('summary', null, t('graphEvidence')), h('p', null, node.evidence)));
    }

    const requestMessages = new Map([
      ['queued', ['graphRequestQueued', 'graphRequestWaiting', 'active']],
      ['awaiting-plan', ['graphRequestPlanning', 'graphRequestWaiting', 'active']],
      ['failed', ['graphRequestFailed', 'graphRequestRetry', 'error']],
      ['interrupted', ['graphRequestInterrupted', 'graphRequestRetry', 'warn']],
      ['finished-without-plan', ['graphRequestNoPlan', 'graphRequestReadReply', 'neutral']],
    ]);

    function RequestNotice({request, t}) {
      const [title, hint, tone] = requestMessages.get(request.state);
      return h('div', {className:'omd-graph-request',role:'status','data-tone':tone,'data-omd-graph-request':request.state},
        h('h3', null, t(title)),
        request.task && h('p', {'data-omd-request-task':true,dir:'auto'}, request.task),
        request.reason && h('p', {className:'omd-graph-note'}, t('graphReason') + ' · ',
          h('code', {'data-omd-request-reason':true}, request.reason)),
        h('p', {className:'omd-graph-note'}, t(hint)));
    }

    function Graph({sessionId, t, watchReset, graphLayout}) {
      const {graph, checked, error, checking, refresh} = useGraph(sessionId, watchReset);
      const [selected, setSelected] = useState(null);
      const layout = useMemo(() => {
        if (!graph?.nodes.length) return null;
        try { return graphLayout(graph.nodes); } catch { return null; }
      }, [graph?.graphVersion, graphLayout]);
      const active = graph?.nodes.find(n => n.id === selected) ??
        graph?.nodes.find(n => n.reconciliation || n.state === 'failed') ??
        graph?.nodes.find(n => n.state === 'running') ?? graph?.nodes[0];
      const populated = graph && graph.status !== 'no-plan' && active;
      const request = graph?.available !== false && requestMessages.has(graph?.request?.state)
        ? h(RequestNotice, {request:graph.request, t}) : null;
      return h('section', {className:'omd-graph','data-omd-graph':sessionId,'aria-label':t('graphTitle')},
        h('style', null, styles),
        populated && request && h('div', null, request, h('p', {className:'omd-graph-note'}, t('graphPrevious'))),
        h('div', {className:'omd-graph-head'}, h('h2', null, graph?.goal || t('graphTitle')),
          populated && h('button', {type:'button',className:'omd-graph-action','data-omd-refresh':true,
            disabled:checking, onClick:() => refresh(true)}, t(checking?'graphChecking':'graphRefresh'))),
        error && h('p', {role:'alert'}, t(graph && error === 'graphError' ? 'graphUpdateError' : error), ' ',
          h('button', {type:'button',className:'omd-graph-action',onClick:() => refresh(false)}, t('graphRetry'))),
        !graph && !error && h('p', {role:'status',className:'omd-graph-note'}, t('graphLoading')),
        !populated && request,
        graph?.status === 'no-plan' && !request && h('div', {className:'omd-graph-empty','data-omd-graph-empty':true},
          h('h3', null, t('graphEmpty')), h('p', {className:'omd-graph-note'},
            t(graph.available === false ? 'graphPresetHint' : 'graphEmptyHint'))),
        populated && h('div', {className:'omd-graph-summary'}, badge(t,graph.status),
          h('span', null, t('graphReported')+' '+graph.nodes.filter(n => n.state === 'reported').length+' / '+graph.nodes.length),
          checked && h('span', {'data-omd-graph-checked':true}, t('graphLastCheck')+' · ',
            checked.status !== graph.status && reason(t,checked.status)+' · ',
            h('time', {dateTime:new Date(checked.at).toISOString()}, new Date(checked.at).toLocaleString()))),
        graph && graph.status !== 'no-plan' && !layout && (active || !request) && h('p', {role:'alert'}, t('graphInvalid')),
        populated && layout && h('div', {className:'omd-graph-work'},
          h(Diagram, {t, graph, layout, selected:active.id, select:setSelected}),
          h(Detail, {t, node:active, nodes:graph.nodes, select:setSelected})));
    }

    return {Graph};
  },
});

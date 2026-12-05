// DSH loads browser plugins as factories. React and the slot renderer belong to the host.
window.__ModuleLoader__.load({
  id: '@happyaspic-byte/oh-my-dsh',
  factory(require) {
    const {createElement: h, useEffect, useId, useRef, useState} = require('react');
    const pkg = '@happyaspic-byte/oh-my-dsh';
    const namespace = 'oh-my-dsh.routes';
    const endpoint = 'api/omd/model-settings';
    const en = {
      heading: 'Model routing', description: 'Select the primary model for each task category. Changes apply to new graphs.',
      preset: 'REA and coding preset', investigator: 'Qwen4 · analysis, review and testing', programmer: 'DeepSeek Flash · design and coding',
      choose: 'Select a model', inherit: 'Inherit the session model', save: 'Save', saving: 'Saving…', saved: 'Saved',
      reload: 'Reload', loading: 'Loading model settings…', reset: 'Discard changes',
      conflict: 'The configuration changed elsewhere. Reload it before editing again.',
      loadFailed: 'Could not load model settings.', saveFailed: 'Could not save changes.',
      catalogFailed: 'Could not load the model catalog.', catalogPartial: 'Some providers could not list their models.',
      allowHint: 'To select a model, enable model selection in Plugins → Subagent and allow that model.',
      ambiguous: 'Choose a provider', unavailable: 'Unavailable', retry: 'Retry', fallbacks: 'Fallbacks', clearChain: 'Saving inheritance will clear these fallbacks.',
      invalidDraft: 'A selected route is no longer available. Choose another model or discard the edit.',
      quick: 'Quick tasks', deep: 'Coding', ultrabrain: 'Complex reasoning', architect: 'Architecture',
      explore: 'Code exploration', research: 'Research', 'visual-engineering': 'Visual engineering',
      writing: 'Writing', review: 'Code review', test: 'Testing', forensics: 'REA analysis', synthesize: 'Synthesis',
      graphTitle:'OMD Graph', graphLoading:'Loading the task graph…', graphError:'Could not load this graph.',
      graphUpdateError:'Could not refresh. Showing the last received graph.',
      graphEmpty:'No graph in this session yet.', graphEmptyHint:'Send /dag-ulw <task> in Chat to request a task graph.',
      graphRequestQueued:'Graph request queued', graphRequestPlanning:'Waiting for the task plan',
      graphRequestFailed:'Graph request failed', graphRequestInterrupted:'Graph request interrupted',
      graphRequestNoPlan:'The turn ended without creating a graph.', graphRequestWaiting:'The tasks will appear here when the plan is ready.',
      graphRequestRetry:'Check the last turn in Chat, then resend /dag-ulw <task> to retry.',
      graphRequestReadReply:'Read the reply in Chat. To continue, ask Oh My DSH to create a task graph.',
      graphPrevious:'Previous graph',
      graphPresetHint:'Select the Oh My DSH (Alpha) preset when starting a new session.',
      graphRefresh:'Check worktree', graphChecking:'Checking…', graphRetry:'Retry', graphLastCheck:'Worktree at last check',
      graphUnavailable:'This session has no accessible graph.', graphInvalid:'The graph contains an invalid dependency.',
      graphDiagram:'Task dependencies', graphDetail:'Task details', graphStatus:'Status', graphDepends:'Depends on', graphNext:'Unblocks',
      graphModel:'Model', graphKind:'Task type', graphAttempt:'Attempts', graphVerify:'Verification', graphCommand:'Command',
      graphExit:'Exit code', graphDirectory:'Working directory', graphScope:'Write scope', graphEvidence:'Report', graphReason:'Reason',
      graphReported:'Reported', graphSession:'Session model', graphNoModel:'Model unavailable',
      'g-planned':'Planned', 'g-blocked':'Blocked', 'g-running':'Running', 'g-reported':'Reported', 'g-failed':'Failed',
      'g-cancelled':'Cancelled', 'g-verified':'Verified', 'g-needs-attention':'Needs attention', 'g-reported-complete':'Reports complete',
      'g-needs-reconciliation':'Run unconfirmed', 'g-reserved':'Reserved', 'g-dispatching':'Starting', 'g-unconfirmed':'Unconfirmed',
      'g-awaiting-revision-check':'Awaiting worktree check', 'g-read':'Read', 'g-write':'Write', 'g-verify':'Verify',
      'g-no-command-required':'No command required', 'g-no-native-result':'No command result yet', 'g-command-passed':'Passed worktree check',
      'g-revision-not-checked':'Passed at last run', 'g-revision-stale-or-unavailable':'Worktree changed or unavailable',
      'g-wrong-working-directory':'Working directory mismatch', 'g-revision-unavailable':'Worktree revision unavailable',
      'g-workspace-changed':'Workspace changed during the check', 'g-unsuccessful-exit':'Command failed', 'g-tool-error':'Tool failed',
      'g-timed-out':'Timed out', 'g-stopped':'Stopped', 'g-no-foreground-result':'No foreground result',
      'g-sandbox-failure':'Sandbox failed', 'g-command-changed':'Command changed', 'g-lane-not-complete':'Task still incomplete',
      'g-different-attempt':'Result belongs to another attempt', 'g-invalid-result':'Invalid result',
      'g-provider':'Model provider failed', 'g-task':'Task failed', 'g-verification':'Verification failed',
      'g-exact-run-unconfirmed':'Could not confirm the recorded run', 'g-dispatch-start-unconfirmed':'Could not confirm dispatch',
    };
    const ko = {
      heading: '작업별 모델', description: '작업 유형마다 처음 사용할 모델을 선택하세요. 저장한 설정은 새 그래프부터 적용됩니다.',
      preset: 'REA 분석과 코딩 프리셋', investigator: 'Qwen4 · 분석, 리뷰, 테스트', programmer: 'DeepSeek Flash · 설계, 코딩',
      choose: '모델 선택', inherit: '세션 모델 상속', save: '저장', saving: '저장 중…', saved: '저장됨',
      reload: '다시 불러오기', loading: '모델 설정을 불러오는 중…', reset: '변경 취소',
      conflict: '다른 곳에서 설정이 변경되었습니다. 다시 불러온 후 편집하세요.',
      loadFailed: '모델 설정을 불러오지 못했습니다.', saveFailed: '설정을 저장하지 못했습니다.',
      catalogFailed: '모델 목록을 불러오지 못했습니다.', catalogPartial: '일부 공급자의 모델 목록을 불러오지 못했습니다.',
      allowHint: '모델을 지정하려면 Plugins → Subagent에서 모델 선택을 켜고 해당 모델을 허용하세요.',
      ambiguous: '공급자를 선택하세요', unavailable: '사용 불가', retry: '다시 시도', fallbacks: '대체 모델', clearChain: '세션 모델 상속을 저장하면 이 대체 모델도 해제됩니다.',
      invalidDraft: '선택한 모델을 더 이상 사용할 수 없습니다. 다른 모델을 고르거나 변경을 취소하세요.',
      quick: '간단한 작업', deep: '코딩', ultrabrain: '복합 추론', architect: '설계',
      explore: '코드 탐색', research: '자료 조사', 'visual-engineering': '화면 구현',
      writing: '문서 작성', review: '코드 리뷰', test: '테스트', forensics: 'REA 분석', synthesize: '결과 종합',
      graphTitle:'OMD 그래프', graphLoading:'작업 그래프를 불러오는 중…', graphError:'그래프를 불러오지 못했습니다.',
      graphUpdateError:'새 상태를 불러오지 못해 마지막으로 받은 그래프를 표시합니다.',
      graphEmpty:'이 세션에는 아직 그래프가 없습니다.', graphEmptyHint:'채팅에 /dag-ulw <작업>을 입력해 작업 그래프를 요청하세요.',
      graphRequestQueued:'그래프 요청이 대기열에 있습니다.', graphRequestPlanning:'작업 계획을 기다리는 중입니다.',
      graphRequestFailed:'그래프 요청에 실패했습니다.', graphRequestInterrupted:'그래프 요청이 중단됐습니다.',
      graphRequestNoPlan:'그래프를 만들지 않고 응답이 끝났습니다.', graphRequestWaiting:'계획이 등록되면 이곳에 작업이 표시됩니다.',
      graphRequestRetry:'채팅에서 마지막 실행을 확인하고 /dag-ulw <작업>을 다시 보내세요.',
      graphRequestReadReply:'채팅에서 답변을 확인하세요. 계속하려면 Oh My DSH에 작업 그래프 생성을 요청하세요.',
      graphPrevious:'이전 그래프',
      graphPresetHint:'새 세션에서 Oh My DSH (Alpha) 프리셋을 선택하세요.',
      graphRefresh:'작업 트리 검사', graphChecking:'검사 중…', graphRetry:'다시 시도', graphLastCheck:'마지막 작업 트리 검사',
      graphUnavailable:'이 세션의 그래프에 접근할 수 없습니다.', graphInvalid:'그래프에 올바르지 않은 작업 의존 관계가 있습니다.',
      graphDiagram:'작업 의존 관계', graphDetail:'작업 상세', graphStatus:'상태', graphDepends:'선행 작업', graphNext:'후속 작업',
      graphModel:'모델', graphKind:'작업 유형', graphAttempt:'시도 횟수', graphVerify:'검증', graphCommand:'명령',
      graphExit:'종료 코드', graphDirectory:'실행 폴더', graphScope:'쓰기 범위', graphEvidence:'작업 보고', graphReason:'사유',
      graphReported:'보고 완료', graphSession:'세션 모델', graphNoModel:'모델 정보 없음',
      'g-planned':'계획됨', 'g-blocked':'선행 작업 대기', 'g-running':'실행 중', 'g-reported':'보고 완료', 'g-failed':'실패',
      'g-cancelled':'취소됨', 'g-verified':'검증 통과', 'g-needs-attention':'확인 필요', 'g-reported-complete':'전체 보고 완료',
      'g-needs-reconciliation':'실행 확인 필요', 'g-reserved':'실행 예약됨', 'g-dispatching':'시작 중', 'g-unconfirmed':'확인되지 않음',
      'g-awaiting-revision-check':'작업 트리 검사 대기', 'g-read':'읽기', 'g-write':'수정', 'g-verify':'검증',
      'g-no-command-required':'지정된 검증 명령 없음', 'g-no-native-result':'명령 결과 대기', 'g-command-passed':'작업 트리 검사 통과',
      'g-revision-not-checked':'지난 실행 통과', 'g-revision-stale-or-unavailable':'작업 트리가 바뀌었거나 확인할 수 없음',
      'g-wrong-working-directory':'실행 폴더 불일치', 'g-revision-unavailable':'작업 트리 버전을 확인할 수 없음',
      'g-workspace-changed':'검사 도중 작업 트리 변경', 'g-unsuccessful-exit':'명령 실패', 'g-tool-error':'도구 오류',
      'g-timed-out':'시간 초과', 'g-stopped':'중단됨', 'g-no-foreground-result':'포그라운드 실행 결과 없음',
      'g-sandbox-failure':'샌드박스 오류', 'g-command-changed':'명령 변경됨', 'g-lane-not-complete':'작업 미완료',
      'g-different-attempt':'다른 시도의 결과', 'g-invalid-result':'올바르지 않은 결과',
      'g-provider':'모델 공급자 오류', 'g-task':'작업 실패', 'g-verification':'검증 실패',
      'g-exact-run-unconfirmed':'기록된 실행을 확인할 수 없음', 'g-dispatch-start-unconfirmed':'작업 시작을 확인할 수 없음',
    };

    function routeKey(route) {
      if (!route) return '';
      return JSON.stringify(route.use ? [route.use] : [route.provider, route.model]);
    }

    function routeLabel(route, models) {
      return route.use ? (route.use + ' · ' + models[route.use]) : (route.provider + ' / ' + route.model);
    }

    function authorizedChoices(groups, policy) {
      const options = new Map();
      if (!policy?.enabled) return options;
      const allowed = new Set(policy.allowedModels.map(routeKey));
      for (const group of groups) {
        for (const model of group.models) {
          const route = {provider: group.id, model: model.id};
          const key = routeKey(route);
          if (allowed.has(key)) options.set(key, route);
        }
      }
      return options;
    }

    function aliasSelection(route, models, policy, options) {
      const allowed = policy?.enabled ? policy.allowedModels : [];
      const matches = allowed.filter(item => item.model === models[route.use]);
      if (matches.length > 1) return {message:'ambiguous'};
      const key = matches.length ? routeKey(matches[0]) : '';
      return options.has(key) ? {key} : {message:'unavailable'};
    }

    // Only send the primary choices that differ from the stored revision.
    function stageSelection(routes, previous, categories, value, options) {
      const next = {...previous};
      for (const category of categories) {
        if (value === routeKey(routes[category]?.[0])) delete next[category];
        else if (!value) next[category] = null;
        else if (options.has(value)) next[category] = options.get(value);
      }
      return next;
    }

    async function settingsRequest(options) {
      const response = await fetch(endpoint, {cache: 'no-store', ...options});
      if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw Object.assign(new Error(details.error || 'HTTP ' + response.status), {status: response.status});
      }
      const value = await response.json();
      return value;
    }

    const styles = `
      .omd-routes {display:grid;gap:12px;min-width:0;color:var(--dsw-alias-label-primary);font:inherit}
      .omd-routes h3,.omd-routes p {margin:0}
      .omd-routes fieldset {margin:0;padding:6px 12px 8px;min-width:0;border:1px solid var(--dsw-alias-border-l4);border-radius:8px}
      .omd-routes legend {padding:0 4px;font-size:13px;font-weight:600}
      .omd-routes h3 {font-size:16px}
      .omd-routes p,.omd-routes small {font-size:12px;color:var(--dsw-alias-label-secondary)}
      .omd-routes [role=alert] {color:var(--dsw-alias-state-error-primary)}
      .omd-routes .omd-row {display:grid;align-items:center;gap:6px 16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l3)}
      .omd-routes label {font-size:13px;font-weight:500}
      .omd-routes label small {display:block;font-weight:normal}
      .omd-routes select,.omd-routes button {font:inherit;font-size:13px;color:inherit;border:1px solid var(--dsw-alias-border-l4);border-radius:6px;background:var(--dsw-alias-bg-base,Canvas);padding:6px 9px}
      .omd-routes select {width:100%;min-width:0}
      .omd-routes .omd-actions {display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .omd-routes .omd-primary {background:var(--dsw-alias-brand-primary,#465edd);color:white}
      .omd-routes button:disabled {opacity:.55}
      .omd-routes .omd-fallback {grid-column:1/-1}
    `;

    function Settings({t, usePolicy, getCatalog, watchCatalog, watchReset}) {
      const id = useId();
      const pendingSave = useRef(null);
      const policy = usePolicy(snapshot => snapshot);
      const [config, setConfig] = useState(null);
      const [changes, setChanges] = useState({});
      const [catalog, setCatalog] = useState({groups: [], failures: []});
      const [catalogError, setCatalogError] = useState(false);
      const [message, setMessage] = useState(null);
      const [saving, setSaving] = useState(false);
      const [reload, setReload] = useState(0);
      const [catalogVersion, setCatalogVersion] = useState(0);

      useEffect(() => {
        const abort = new AbortController();
        setSaving(false);
        setConfig(null);
        setChanges({});
        setMessage(null);
        settingsRequest({signal: abort.signal}).then(value => {
          if (!abort.signal.aborted) setConfig(value);
        }).catch(error => {
          if (!abort.signal.aborted) setMessage({key: 'loadFailed', error: error.message});
        });
        return () => { abort.abort(); pendingSave.current?.abort(); };
      }, [reload]);

      useEffect(() => watchReset(() => {
        setReload(n => n + 1);
        setCatalogVersion(n => n + 1);
      }), [watchReset]);
      useEffect(() => watchCatalog(() => setCatalogVersion(version => version + 1)), [watchCatalog]);
      useEffect(() => {
        let current = true;
        setCatalogError(false);
        getCatalog().then(result => {
          if (!current) return;
          if (result.ok) setCatalog(result.value);
          else { setCatalog({groups: [], failures: []}); setCatalogError(true); }
        }).catch(() => {
          if (current) { setCatalog({groups: [], failures: []}); setCatalogError(true); }
        });
        return () => { current = false; };
      }, [getCatalog, catalogVersion]);

      const options = authorizedChoices(catalog.groups, policy.value);
      const dirty = Object.keys(changes).length > 0;
      const invalid = Object.values(changes).some(route => route && !options.has(routeKey(route)));
      const conflicted = message?.key === 'conflict';
      function edit(categories, value) {
        setChanges(previous => stageSelection(config.routes, previous, categories, value, options));
        setMessage(null);
      }

      async function save(event) {
        event.preventDefault();
        if (!config || !dirty || invalid || saving || conflicted) return;
        const abort = new AbortController();
        pendingSave.current = abort;
        setSaving(true);
        try {
          const next = await settingsRequest({
            signal: abort.signal, method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({revision: config.revision, changes}),
          });
          if (abort.signal.aborted) return;
          setConfig(next);
          setChanges({});
          setMessage({key: 'saved'});
        } catch (error) {
          if (abort.signal.aborted) return;
          setMessage(error.status === 409 ? {key:'conflict'} : {key:'saveFailed', error:error.message});
        } finally {
          if (!abort.signal.aborted) setSaving(false);
        }
      }

      function presetPicker(label, categories) {
        const values = categories.map(category => {
          const route = Object.hasOwn(changes, category) ? changes[category] : config.routes[category]?.[0];
          if (!route?.use) return routeKey(route);
          return aliasSelection(route, config.models, policy.value, options).key || '';
        });
        const selected = options.has(values[0]) && values.every(value => value === values[0]) ? values[0] : '';
        const selectId = id + '-' + label;
        return h('div', {className:'omd-row'},
          h('label', {htmlFor:selectId}, t(label)),
          h('select', {id:selectId, 'data-omd-preset':label, value:selected,
            disabled:!options.size || saving || conflicted,
            onChange:e => edit(categories, e.target.value)},
            h('option', {value:'', disabled:true}, t('choose')),
            ...Array.from(options, ([value, route]) => h('option', {key:value, value}, routeLabel(route, config.models)))),
        );
      }

      function row(category) {
        const chain = config.routes[category] ?? [];
        const primary = chain[0];
        const selected = Object.hasOwn(changes, category) ? changes[category] : primary;
        const key = routeKey(selected);
        const fallback = chain.slice(1);
        const selectId = id + '-' + category;
        const items = [h('option', {key:'', value:''}, t('inherit'))];
        // Keep an alias or a disappeared saved route visibly selected; edits to other rows leave it untouched.
        if (primary && !options.has(routeKey(primary))) {
          let label = routeLabel(primary, config.models);
          const message = primary.use
            ? aliasSelection(primary, config.models, policy.value, options).message : 'unavailable';
          if (message) label += ' · ' + t(message);
          items.push(h('option', {key:routeKey(primary), value:routeKey(primary)}, label));
        }
        if (selected && key !== routeKey(primary) && !options.has(key)) {
          items.push(h('option', {key, value:key, disabled:true}, routeLabel(selected, config.models) + ' · ' + t('unavailable')));
        }
        for (const [value, route] of options) items.push(h('option', {key:value, value}, routeLabel(route, config.models)));
        return h('div', {key:category, className:'omd-row'},
          h('label', {htmlFor:selectId}, t(category), h('small', null, category)),
          h('select', {id:selectId, 'data-omd-category':category, value:key, disabled:saving || conflicted,
            onChange:e => edit([category], e.target.value)}, ...items),
          fallback.length > 0 && h('small', {className:'omd-fallback'},
            t('fallbacks') + ' · ' + fallback.map(route => routeLabel(route, config.models)).join(' → '),
            !key && ' ' + t('clearChain')),
        );
      }

      return h('form', {className:'omd-routes', onSubmit:save, 'aria-labelledby':id}, h('style', null, styles),
        h('h3', {id}, t('heading')), h('p', null, t('description')),
        !config && !message && h('p', {role:'status'}, t('loading')),
        (catalogError || catalog.failures.length > 0) && h('div', {className:'omd-actions'},
          h('p', {role:'status'}, t(catalogError ? 'catalogFailed' : 'catalogPartial')),
          h('button', {type:'button', onClick:() => setCatalogVersion(n => n + 1)}, t('retry'))),
        config && policy.status !== 'loading' && !options.size && h('p', null, t('allowHint')),
        config && h('fieldset', null, h('legend', null, t('preset')),
          presetPicker('investigator', ['forensics', 'research', 'explore', 'review', 'test']),
          presetPicker('programmer', ['architect', 'deep'])),
        config && h('div', null, ...config.categories.map(row)),
        h('div', {className:'omd-actions'},
          config && h('button', {className:'omd-primary', type:'submit', disabled:!dirty || saving || invalid || conflicted},
            t(saving ? 'saving' : 'save')),
          dirty && !conflicted && h('button', {type:'button', disabled:saving, onClick:() => { setChanges({}); setMessage(null); }}, t('reset')),
          (conflicted || message?.key === 'loadFailed') && h('button', {type:'button', onClick:() => setReload(n => n + 1)}, t('reload')),
          invalid && h('p', {role:'alert'}, t('invalidDraft')),
          message && h('p', {role:message.key === 'saved' ? 'status' : 'alert'},
            t(message.key) + (message.error ? ' ' + message.error : '')),
        ));
    }

    function GraphTab({sessionId, t, watchReset}) {
      const [chunks, setChunks] = useState(null);
      const [error, setError] = useState(false);
      const [reload, setReload] = useState(0);
      useEffect(() => {
        let active = true;
        setError(false);
        Promise.all([require.async('./client.graph.js'), require.async('./client.graph-layout.js')])
          .then(([view, layout]) => { if (active) setChunks({Graph:view.Graph, graphLayout:layout.graphLayout}); })
          .catch(() => { if (active) setError(true); });
        return () => { active = false; };
      }, [reload]);
      if (error) return h('p', {role:'alert'}, t('graphError'), ' ',
        h('button', {type:'button', onClick:() => setReload(n => n + 1)}, t('graphRetry')));
      if (!chunks) return h('p', {role:'status'}, t('graphLoading'));
      return h(chunks.Graph, {key:sessionId, sessionId, t, watchReset, graphLayout:chunks.graphLayout});
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(namespace, {en, ko}), 'OMD model settings labels');
      const scope = ctx.configForms.get('subagent-model-selection-settings');
      const face = {
        hooks: {policy: {getSnapshot: () => scope.getSnapshot(), subscribe: listener => scope.subscribe(listener)}},
        getCatalog: () => ctx.remote.session.modelCatalog(),
        watchReset: listener => ctx.on('connection/reset', listener),
        watchCatalog: listener => {
          const offAdapters = ctx.remote.$on('llm/adapters-updated', listener);
          const offSettings = ctx.remote.$on('settings/document-updated', listener);
          return () => { offAdapters(); offSettings(); };
        },
      };
      const shared = {locale:namespace, inject:() => face};
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        ...shared, name:'settings.section', id:'oh-my-dsh', label:() => 'Oh My DSH', order:55,
      }, Settings));
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        ...shared, name:'plugins.bundle.config', key:pkg,
      }, Settings));
      ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name:'conversation.view', id:'omd-graph', order:20, locale:namespace,
        label:() => ctx.locale.bind(namespace)('graphTitle'), inject:() => ({watchReset:face.watchReset}),
      }, GraphTab));
    }

    return {inject:['slots', 'locale', 'remote', 'remote.session', 'configForms'], apply, aliasSelection, authorizedChoices, stageSelection};
  },
});

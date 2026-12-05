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
    }

    return {inject:['slots', 'locale', 'remote', 'remote.session', 'configForms'], apply, aliasSelection, authorizedChoices, stageSelection};
  },
});

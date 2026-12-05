import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function clientModule(file, react) {
  const source = readFileSync(new URL('../client/' + file, import.meta.url), 'utf8');
  let plugin;
  vm.runInNewContext(source, {window:{__ModuleLoader__:{load(chunk) {
    plugin = chunk.factory(name => { assert.equal(name, 'react'); return react; });
  }}}});
  return plugin;
}

let dictionaries;
clientModule('settings.js', {}).apply({
  locale:{register(_namespace, values) { dictionaries = values; }},
  configForms:{get() {}}, effect(run) { run(); }, slots:{inject() {}},
});

function draw(graph, language = 'ko') {
  const elements = [];
  const react = {
    createElement(type, props, ...children) {
      return {type, props:props ?? {}, children};
    },
    useState(initial) { return [initial?.checking === false ? {...initial, graph} : initial, () => {}]; },
    useEffect() {}, useRef() { return {}; }, useMemo(make) { return make(); }, useId() { return 'test'; },
  };
  const {Graph} = clientModule('client.graph.js', react);
  const {graphLayout} = clientModule('client.graph-layout.js', react);
  function visit(element) {
    if (Array.isArray(element)) { element.forEach(visit); return; }
    if (!element || typeof element !== 'object') return;
    if (typeof element.type === 'function') { visit(element.type(element.props)); return; }
    elements.push(element);
    element.children.forEach(visit);
  }
  visit(Graph({sessionId:'doc-session', t:key=>dictionaries[language][key] ?? key, graphLayout}));
  return elements;
}

const task = 'README 설치 예제와 사용법을 확인해줘.';
const progress = (state, fields = {}) => ({
  status:({failed:'planning-failed', interrupted:'planning-interrupted', 'finished-without-plan':state})[state] ?? 'planning',
  graphVersion:null, nodes:[], request:{state, task, ...fields},
});
const marked = (rows, key) => rows.filter(row => Object.hasOwn(row.props, key));
const textIn = rows => rows.flatMap(row => row.type === 'style' ? [] : row.children.filter(s => typeof s === 'string'));

test('queued, planning, failed, interrupted and unplanned requests show the task and a localized next step', () => {
  for (const [state, title, hint] of [
    ['queued','graphRequestQueued','graphRequestWaiting'],
    ['awaiting-plan','graphRequestPlanning','graphRequestWaiting'],
    ['failed','graphRequestFailed','graphRequestRetry'],
    ['interrupted','graphRequestInterrupted','graphRequestRetry'],
    ['finished-without-plan','graphRequestNoPlan','graphRequestReadReply'],
  ]) {
    for (const language of ['ko','en']) {
      const rows = draw(progress(state, state === 'failed' ? {reason:'RATE_LIMIT'} : {}), language);
      assert.equal(marked(rows, 'data-omd-graph-request')[0].props['data-omd-graph-request'], state);
      assert.deepEqual(marked(rows, 'data-omd-request-task')[0].children, [task]);
      assert.ok(textIn(rows).includes(dictionaries[language][title]));
      assert.ok(textIn(rows).includes(dictionaries[language][hint]));
      assert.ok(!textIn(rows).includes(dictionaries[language].graphInvalid));
      assert.equal(marked(rows, 'data-omd-graph-empty').length, 0);
      assert.equal(marked(rows, 'data-omd-node').length, 0);
      assert.equal(marked(rows, 'data-omd-refresh').length, 0);
      if (state === 'failed') assert.deepEqual(marked(rows, 'data-omd-request-reason')[0].children, ['RATE_LIMIT']);
    }
  }
});

test('a new pending request coexists with the old graph until its actual replacement arrives', () => {
  const node = {id:'read', kind:'read', category:'review', task:'Inspect README', deps:[], state:'reported', attempts:1};
  const graph = {status:'reported-complete', goal:'Check README', graphVersion:'a', nodes:[node]};
  const ongoing = draw({...graph, request:progress('queued').request});
  assert.ok(textIn(ongoing).includes(dictionaries.ko.graphPrevious));
  assert.equal(marked(ongoing, 'data-omd-node')[0].props['data-omd-node'], 'read');
  assert.equal(marked(ongoing, 'data-omd-graph-request').length, 1);
  const replacement = draw({...graph, goal:'Follow-up', graphVersion:'b'});
  assert.equal(marked(replacement, 'data-omd-graph-request').length, 0);
  assert.ok(!textIn(replacement).includes(dictionaries.ko.graphPrevious));
  assert.equal(marked(replacement, 'data-omd-node').length, 1);
});

test('an empty session keeps its preset-specific guidance without a pending request', () => {
  const graph = {status:'no-plan', graphVersion:null, nodes:[]};
  for (const [value,hint] of [[graph, 'graphEmptyHint'], [{...graph,available:false}, 'graphPresetHint']]) {
    const rows = draw(value);
    assert.equal(marked(rows, 'data-omd-graph-request').length, 0);
    assert.equal(marked(rows, 'data-omd-graph-empty').length, 1);
    assert.ok(textIn(rows).includes(dictionaries.ko[hint]));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const url = new URL('../client/client.graph-layout.js', import.meta.url);
let layout;
vm.runInNewContext(readFileSync(url,'utf8'), {window:{__ModuleLoader__:{load(chunk) {
  assert.equal(chunk.id,'@happyaspic-byte/oh-my-dsh');
  assert.equal(chunk.chunk,'client.graph-layout.js');
  const {graphLayout} = chunk.factory();
  layout = nodes => JSON.parse(JSON.stringify(graphLayout(nodes)));
}}}});
const lane = (id,...deps) => ({id,deps});
const boxesById = graph => new Map(graph.nodes.map(box => [box.id,box]));

// The layout emits absolute orthogonal SVG paths. Inspect the segments rather than
// maintain pixel snapshots that would break when the drawing is resized.
function pathPoints(path) {
  const tokens = path.split(/\s+/);
  const points = [];
  for (let i = 0; i < tokens.length;) {
    const op = tokens[i++];
    const [x, y] = points.at(-1) ?? [0, 0];
    if (op === 'M') points.push([Number(tokens[i++]), Number(tokens[i++])]);
    else if (op === 'H') points.push([Number(tokens[i++]), y]);
    else if (op === 'V') points.push([x, Number(tokens[i++])]);
    else assert.fail('Unexpected path command ' + op);
  }
  return points;
}

function assertEdgesClear(graph) {
  const byId = boxesById(graph);
  for (const edge of graph.edges) {
    const a = byId.get(edge.from), b = byId.get(edge.to);
    const points = pathPoints(edge.path);
    assert.deepEqual(points[0], [a.x + a.width / 2, a.y + a.height]);
    assert.deepEqual(points.at(-1), [b.x + b.width / 2, b.y]);
    for (const [i,[x,y]] of points.entries()) {
      assert.ok(x >= 0 && x <= graph.width && y >= 0 && y <= graph.height);
      if (i === 0) continue;
      const [prevX, prevY] = points[i - 1];
      for (const box of graph.nodes) {
        const overlapsX = Math.min(x,prevX) < box.x + box.width && Math.max(x,prevX) > box.x;
        const overlapsY = Math.min(y,prevY) < box.y + box.height && Math.max(y,prevY) > box.y;
        assert.ok(!(overlapsX && overlapsY), edge.from + ' → ' + edge.to + ' overlaps ' + box.id);
      }
    }
  }
}

test('diamond join and disconnected roots preserve only real dependencies, independent of input ordering', () => {
  const plan = [lane('join','b','a'),lane('a','root'),lane('extra'),lane('b','root'),lane('root')];
  const original = structuredClone(plan);
  const graph = layout(plan);
  assert.deepEqual(plan, original);
  assert.deepEqual(layout(plan.toReversed().map(n => ({...n,deps:n.deps.toReversed()}))), graph);
  const boxes = boxesById(graph);
  assert.equal(boxes.get('extra').y, boxes.get('root').y);
  assert.equal(boxes.get('a').y, boxes.get('b').y);
  assert.ok(boxes.get('a').y > boxes.get('root').y);
  assert.ok(boxes.get('join').y > boxes.get('a').y);
  assert.deepEqual(graph.edges.map(e => [e.from,e.to]).sort(),
    [['root','a'],['root','b'],['a','join'],['b','join']].sort());
  assertEdgesClear(graph);
});

test('a long dependency edge clears all centered intermediate cards', () => {
  const graph = layout([lane('one'),lane('two','one'),lane('three','two'),lane('final','one','three')]);
  assert.equal(graph.nodes.length,4);
  assert.equal(graph.edges.length,4);
  assertEdgesClear(graph);
});

test('64 lanes fit a scrolling sidebar with stable full-length IDs and no overlapping boxes', () => {
  const start = 'a'.repeat(64);
  const children = Array.from({length:62},(_,i) => 'task-' + i);
  const graph = layout([lane('finish',...children,start),...children.map(id=>lane(id,start)),lane(start)]);
  const rows = new Map();
  for (const box of graph.nodes) {
    const siblings = rows.get(box.y) ?? [];
    for (const other of siblings) assert.ok(other.x + other.width <= box.x || box.x + box.width <= other.x);
    siblings.push(box);
    rows.set(box.y,siblings);
  }
  assert.equal(graph.nodes.length,64);
  assert.equal(graph.edges.length,125);
  assert.ok(rows.size > 2);
  assert.ok([...rows.values()].every(row => row.length <= 2));
  assert.ok(graph.width <= 400);
  assert.ok(boxesById(graph).has(start));
  assertEdgesClear(graph);
});

test('empty, omitted deps, duplicate prerequisites and invalid graphs cannot produce phantom edges', () => {
  assert.deepEqual(layout([]), {width:0,height:0,nodes:[],edges:[]});
  assert.equal(layout([{id:'constructor'},lane('b','constructor','constructor')]).edges.length,1);
  assert.throws(()=>layout([lane('a','unknown')]), /Unknown graph dependency/);
  assert.throws(()=>layout([lane('a','b'),lane('b','a')]), /Cyclic/);
  assert.throws(()=>layout([lane('a'),lane('a')]), /unique/);
  assert.throws(()=>layout([{id:'a',deps:'b'}]), /dependencies/);
});

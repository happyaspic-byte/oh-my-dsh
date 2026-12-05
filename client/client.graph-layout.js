// DSH loads this chunk through the same versioned client bundle as the graph tab.
window.__ModuleLoader__.load({
  id: '@happyaspic-byte/oh-my-dsh',
  chunk: 'client.graph-layout.js',
  factory() {
    const cardWidth = 166;
    const cardHeight = 86;
    const columnGap = 22;
    const rowGap = 42;
    const margin = 12;
    const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    const center = box => box.x + box.width / 2;

    function graphLayout(nodes) {
      if (!Array.isArray(nodes)) throw new Error('Graph nodes must be an array');
      if (!nodes.length) return {width:0, height:0, nodes:[], edges:[]};
      const dependencies = new Map(), successors = new Map();
      for (const node of nodes) {
        if (!node || typeof node.id !== 'string' || !node.id || dependencies.has(node.id)) {
          throw new Error('Graph nodes need unique, nonempty IDs');
        }
        if (node.deps !== undefined && !Array.isArray(node.deps)) throw new Error('Invalid node dependencies');
        dependencies.set(node.id, [...new Set(node.deps)].sort(compare));
        successors.set(node.id, []);
      }
      const pending = new Map();
      for (const [id, deps] of dependencies) {
        pending.set(id, deps.length);
        for (const dep of deps) {
          if (!successors.has(dep)) throw new Error('Unknown graph dependency: ' + dep);
          successors.get(dep).push(id);
        }
      }

      // Each level becomes ready only after its deepest prerequisite.
      const levels = [];
      let ready = [...pending.keys()].filter(id => pending.get(id) === 0);
      let visited = 0;
      while (ready.length) {
        levels.push(ready);
        visited += ready.length;
        const next = [];
        for (const id of ready) {
          for (const child of successors.get(id)) {
            const remaining = pending.get(child) - 1;
            pending.set(child, remaining);
            if (!remaining) next.push(child);
          }
        }
        ready = next;
      }
      if (visited !== nodes.length) throw new Error('Cyclic graph dependencies');

      // Wrap independent siblings so the graph stays at most two cards wide in the sidebar.
      const columns = levels.some(level => level.length > 1) ? 2 : 1;
      const width = 2 * margin + columns * cardWidth + (columns - 1) * columnGap;
      const boxes = new Map();
      let row = 0;
      for (const level of levels) {
        const anchor = new Map(level.map(id => {
          const deps = dependencies.get(id);
          const parentCenter = deps.reduce((sum, dep) => sum + center(boxes.get(dep)), 0);
          return [id, deps.length ? parentCenter / deps.length : width / 2];
        }));
        level.sort((a, b) => anchor.get(a) - anchor.get(b) || compare(a, b));
        for (let i = 0; i < level.length; i += columns) {
          const count = Math.min(columns, level.length - i);
          const left = (width - count * cardWidth - (count - 1) * columnGap) / 2;
          for (let col = 0; col < count; col++) {
            const id = level[i + col];
            boxes.set(id, {id, x:left + col * (cardWidth + columnGap),
              y:margin + row * (cardHeight + rowGap), width:cardWidth, height:cardHeight});
          }
          row++;
        }
      }

      const positioned = [...boxes.values()];
      const edges = [];
      for (const target of positioned) {
        for (const from of dependencies.get(target.id)) {
          const source = boxes.get(from);
          edges.push({from, to:target.id, path:edgePath(source, target, width, positioned)});
        }
      }
      return {width, height:2 * margin + row * cardHeight + (row - 1) * rowGap, nodes:positioned, edges};
    }

    function edgePath(source, target, width, boxes) {
      const start = center(source), end = center(target);
      const bottom = source.y + source.height;
      const leave = bottom + rowGap / 3, arrive = target.y - rowGap / 3;
      // A skip edge can use a center/column gap only when it clears every intervening card.
      // The outer gutters always provide a path, even when an intermediate card is centered.
      const between = boxes.filter(box => box.y > source.y && box.y < target.y);
      const lanes = [start, end, width / 2, margin / 2, width - margin / 2];
      const clear = lanes.filter(x => between.every(box => x < box.x || x > box.x + box.width));
      const distance = x => Math.abs(x - start) + Math.abs(x - end);
      clear.sort((a,b) => distance(a) - distance(b));
      const x = clear[0];
      return 'M ' + start + ' ' + bottom + ' V ' + leave + ' H ' + x + ' V ' + arrive + ' H ' + end + ' V ' + target.y;
    }

    return {graphLayout};
  },
});

// Table model: HTML <table> with rowspan/colspan <-> list of anchored cells on a grid.
// A cell = {r, c, rs, cs, text, head}. The grid has no holes: every slot is covered by exactly one cell.
// Pure functions (no DOM except parse), so they can be unit-tested in node with a DOMParser shim.
'use strict';
const Table = (() => {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function cellText(td) {             // keep line breaks, drop other markup
    const h = td.innerHTML.replace(/<br\s*\/?>/gi, '\n');
    const d = document.createElement('div'); d.innerHTML = h;
    return d.textContent.replace(/[ \t]+\n/g, '\n').trim();
  }

  function parse(html) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    const tb = doc.querySelector('table');
    if (!tb) return null;
    const cells = [], occ = [];
    let r = 0;
    for (const tr of tb.querySelectorAll('tr')) {
      occ[r] = occ[r] || [];
      let c = 0;
      for (const td of tr.children) {
        if (!/^T[DH]$/.test(td.tagName)) continue;
        while (occ[r][c]) c++;
        const rs = Math.max(1, parseInt(td.getAttribute('rowspan') || '1', 10) || 1);
        const cs = Math.max(1, parseInt(td.getAttribute('colspan') || '1', 10) || 1);
        const cell = {r, c, rs, cs, text: cellText(td), head: td.tagName === 'TH'};
        cells.push(cell);
        for (let i = r; i < r + rs; i++) { occ[i] = occ[i] || []; for (let j = c; j < c + cs; j++) occ[i][j] = cell; }
        c += cs;
      }
      r++;
    }
    return normalize({cells});
  }

  // fix ragged / overflowing tables: clip spans to the grid, fill holes with empty cells
  function normalize(t) {
    // rows = rows that anchor a cell (a rowspan past the last <tr> is clipped); t.R/t.C keep rows/cols added empty
    let R = t.R || 0, C = t.C || 0;
    for (const x of t.cells) { R = Math.max(R, x.r + 1); C = Math.max(C, x.c + x.cs); }
    const occ = Array.from({length: R}, () => Array(C).fill(null)), cells = [];
    for (const x of t.cells) {
      if (occ[x.r][x.c]) continue;
      x.rs = Math.min(x.rs, R - x.r); x.cs = Math.min(x.cs, C - x.c);
      let ok = true;                                     // shrink a span that would overlap an earlier cell
      for (let i = x.r; i < x.r + x.rs && ok; i++) for (let j = x.c; j < x.c + x.cs; j++) if (occ[i][j]) { ok = false; break; }
      if (!ok) { x.rs = 1; x.cs = 1; }
      for (let i = x.r; i < x.r + x.rs; i++) for (let j = x.c; j < x.c + x.cs; j++) occ[i][j] = x;
      cells.push(x);
    }
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++)
      if (!occ[i][j]) { const e = {r: i, c: j, rs: 1, cs: 1, text: '', head: false}; occ[i][j] = e; cells.push(e); }
    cells.sort((a, b) => a.r - b.r || a.c - b.c);
    return {R, C, cells};
  }

  function grid(t) {
    const occ = Array.from({length: t.R}, () => Array(t.C).fill(null));
    t.cells.forEach((x, k) => { for (let i = x.r; i < x.r + x.rs; i++) for (let j = x.c; j < x.c + x.cs; j++) occ[i][j] = k; });
    return occ;
  }

  function toHtml(t) {
    const rows = Array.from({length: t.R}, () => []);
    for (const x of t.cells) rows[x.r].push(x);
    // leading rows whose cells are all <th> form the <thead>
    let nh = 0;
    while (nh < t.R && rows[nh].length && rows[nh].every(x => x.head)) nh++;
    const tr = (cs, ind) => `${ind}<tr>\n` + cs.sort((a, b) => a.c - b.c).map(x => {
      const tag = x.head ? 'th' : 'td';
      const at = (x.rs > 1 ? ` rowspan="${x.rs}"` : '') + (x.cs > 1 ? ` colspan="${x.cs}"` : '');
      return `${ind}  <${tag}${at}>${esc(x.text).replace(/\n/g, '<br>')}</${tag}>\n`;
    }).join('') + `${ind}</tr>\n`;
    let h = '<table>\n';
    if (nh) h += '  <thead>\n' + rows.slice(0, nh).map(r => tr(r, '    ')).join('') + '  </thead>\n';
    h += '  <tbody>\n' + rows.slice(nh).map(r => tr(r, '    ')).join('') + '  </tbody>\n';
    return h + '</table>';
  }

  const clone = t => ({R: t.R, C: t.C, cells: t.cells.map(x => ({...x}))});

  // smallest rectangle containing the two cells and every span it cuts
  function expandRange(t, a, b) {
    let r0 = Math.min(a.r, b.r), c0 = Math.min(a.c, b.c);
    let r1 = Math.max(a.r + a.rs, b.r + b.rs) - 1, c1 = Math.max(a.c + a.cs, b.c + b.cs) - 1;
    for (let changed = true; changed;) {
      changed = false;
      for (const x of t.cells) {
        const inter = x.r <= r1 && x.r + x.rs - 1 >= r0 && x.c <= c1 && x.c + x.cs - 1 >= c0;
        if (!inter) continue;
        const nr0 = Math.min(r0, x.r), nc0 = Math.min(c0, x.c), nr1 = Math.max(r1, x.r + x.rs - 1), nc1 = Math.max(c1, x.c + x.cs - 1);
        if (nr0 !== r0 || nc0 !== c0 || nr1 !== r1 || nc1 !== c1) { r0 = nr0; c0 = nc0; r1 = nr1; c1 = nc1; changed = true; }
      }
    }
    return {r0, c0, r1, c1};
  }

  function inRange(x, g) { return x.r >= g.r0 && x.c >= g.c0 && x.r + x.rs - 1 <= g.r1 && x.c + x.cs - 1 <= g.c1; }

  function merge(t, g) {
    t = clone(t);
    const inside = t.cells.filter(x => inRange(x, g));
    if (inside.length < 2) return t;
    const text = inside.map(x => x.text).filter(Boolean).join(' ');
    const head = inside.every(x => x.head);
    t.cells = t.cells.filter(x => !inRange(x, g));
    t.cells.push({r: g.r0, c: g.c0, rs: g.r1 - g.r0 + 1, cs: g.c1 - g.c0 + 1, text, head});
    return normalize(t);
  }

  function split(t, k) {           // a spanning cell -> 1x1 cells, text stays in the top-left one
    t = clone(t); const x = t.cells[k];
    if (!x || (x.rs === 1 && x.cs === 1)) return t;
    for (let i = x.r; i < x.r + x.rs; i++) for (let j = x.c; j < x.c + x.cs; j++)
      if (i !== x.r || j !== x.c) t.cells.push({r: i, c: j, rs: 1, cs: 1, text: '', head: x.head});
    x.rs = 1; x.cs = 1;
    return normalize(t);
  }

  function insertRow(t, at) {      // new empty row before index `at` (0..R)
    t = clone(t);
    for (const x of t.cells) {
      if (x.r >= at) x.r++;
      else if (x.r + x.rs > at) x.rs++;          // a span crossing the boundary grows over the new row
    }
    t.R++;
    return normalize(t);              // holes in the new row are filled with empty cells
  }

  function insertCol(t, at) {
    t = clone(t);
    for (const x of t.cells) {
      if (x.c >= at) x.c++;
      else if (x.c + x.cs > at) x.cs++;
    }
    t.C++;
    return normalize(t);
  }

  function deleteRow(t, r) {
    if (t.R <= 1) return t;
    t = clone(t); const keep = [];
    for (const x of t.cells) {
      if (x.r === r && x.rs === 1) continue;          // lives only in this row
      if (x.r === r) { x.rs--; }                      // anchored here but spans down: starts at the next row (same index after shift)
      else if (x.r < r && x.r + x.rs > r) x.rs--;     // crosses the row from above
      else if (x.r > r) x.r--;
      keep.push(x);
    }
    t.cells = keep; t.R--;
    return normalize(t);
  }

  function deleteCol(t, c) {
    if (t.C <= 1) return t;
    t = clone(t); const keep = [];
    for (const x of t.cells) {
      if (x.c === c && x.cs === 1) continue;
      if (x.c === c) { x.cs--; }
      else if (x.c < c && x.c + x.cs > c) x.cs--;
      else if (x.c > c) x.c--;
      keep.push(x);
    }
    t.cells = keep; t.C--;
    return normalize(t);
  }

  function empty(R, C) {
    const cells = [];
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) cells.push({r: i, c: j, rs: 1, cs: 1, text: '', head: i === 0});
    return {R, C, cells};
  }

  return {parse, normalize, grid, toHtml, expandRange, inRange, merge, split, insertRow, insertCol, deleteRow, deleteCol, empty, clone};
})();
if (typeof module !== 'undefined') module.exports = Table;

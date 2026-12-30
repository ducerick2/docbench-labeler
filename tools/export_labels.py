#!/usr/bin/env python3
"""Export corrected pages as v2 records (one JSON per line).

    python3 tools/export_labels.py --data DATA --set printed --out printed_v2.jsonl [--status done]

Each record: id, image, width, height, orientation, status, user, rev, updated, note, blocks.
A block keeps cls / quad (normalised, raw image frame, TL-TR-BR-BL in reading direction) / content / pending / origin
fields as saved by the tool, and gets `words`: the detector word boxes of the page whose centre lies inside its quad
(the reading order of the blocks is the list order).
"""
import argparse, json, os


def inside(pt, q):
    """point in convex/concave quad (ray casting)."""
    x, y = pt; P = [(q[2 * i], q[2 * i + 1]) for i in range(4)]; c = False
    for i in range(4):
        (x1, y1), (x2, y2) = P[i], P[(i + 1) % 4]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1 + 1e-12) + x1: c = not c
    return c


def centre(q): return (sum(q[0::2]) / 4, sum(q[1::2]) / 4)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--data', required=True); ap.add_argument('--set', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--status', default='done', help='comma list of statuses to export (todo,doing,done,skip)')
    a = ap.parse_args()
    keep = set(a.status.split(','))
    ix = json.load(open(f'{a.data}/index.json')); n = 0
    with open(a.out, 'w') as fo:
        for p in ix['sets'][a.set]:
            lf = f'{a.data}/labels/{p}.json'
            if not os.path.exists(lf): continue
            lab = json.load(open(lf))
            if lab['status'] not in keep: continue
            page = json.load(open(f'{a.data}/pages/{p}.json'))
            words = [w for b in page['blocks'] for w in b.get('words', [])] + page.get('orphan_words', [])
            used = set(); blocks = []
            for b in lab['blocks']:
                ws = [i for i, w in enumerate(words) if i not in used and inside(centre(w['quad']), b['quad'])]
                used.update(ws)
                blocks.append({**b, 'words': [{'quad': words[i]['quad'], 'hw': words[i].get('hw', False)} for i in ws]})
            rec = {'id': p, 'set': a.set, 'image': page['image'], 'width': page['width'], 'height': page['height'],
                   'orientation': page.get('orientation', 0), 'doc_type': page.get('doc_type', ''),
                   **{k: lab.get(k) for k in ('status', 'user', 'rev', 'updated', 'note')}, 'blocks': blocks,
                   'orphan_words': [{'quad': w['quad'], 'hw': w.get('hw', False)} for i, w in enumerate(words) if i not in used]}
            fo.write(json.dumps(rec, ensure_ascii=False) + '\n'); n += 1
    print(f'{n} pages -> {a.out}')


if __name__ == '__main__':
    main()

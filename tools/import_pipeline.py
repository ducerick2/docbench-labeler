#!/usr/bin/env python3
"""Import v2 pseudo-labels of one relabel shard into a labeler data dir.

    python3 tools/import_pipeline.py --data DATA --set printed --shard /path/to/shards/bp000 \
        --image-root /path/to/images [--jsonl out/bench_v2.jsonl]

The shard is the layout of the relabel pipeline: pilot.tsv (page, key, type, lro_label, ...), out/orient.json and the
exported records (one JSON per line: image, width, height, orientation, blocks[{cls, quad, content, pending, words,..}],
orphan_words). Pages the pipeline could not label are imported with no blocks, so they can be labelled from scratch.
`lro_label` (old human Layout+RO, pixel polys of a near-identical image) is attached as a reference layer `ref`.
Images are referenced by absolute path; nothing is copied.
"""
import argparse, csv, json, os

REF_CLASS = {'equation': 'formula', 'aside_text': 'text', 'number': 'page_number'}


def ref_layer(path):
    d = json.load(open(path)); W, H = d['metadata']['width'], d['metadata']['height']; out = []
    for i, l in enumerate(sorted(d['layouts'], key=lambda l: l.get('reading_order', 0))):
        pts = l['poly']
        if len(pts) != 4:
            xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
            pts = [[min(xs), min(ys)], [max(xs), min(ys)], [max(xs), max(ys)], [min(xs), max(ys)]]
        q = []
        for x, y in pts: q += [round(min(1, max(0, x / W)), 5), round(min(1, max(0, y / H)), 5)]
        out.append({'cls': REF_CLASS.get(l['class'], l['class']), 'quad': q, 'content': l.get('content') or '', 'order': i})
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--data', required=True); ap.add_argument('--set', required=True); ap.add_argument('--shard', required=True)
    ap.add_argument('--jsonl', default='out/bench_v2.jsonl'); ap.add_argument('--image-root', required=True, help='directory the `key` column of pilot.tsv is relative to')
    ap.add_argument('--source', default='pipeline v2 (consensus_b)')
    a = ap.parse_args()
    os.makedirs(f'{a.data}/pages', exist_ok=True)
    rows = list(csv.DictReader(open(f'{a.shard}/pilot.tsv'), delimiter='\t'))
    orient = json.load(open(f'{a.shard}/out/orient.json')) if os.path.exists(f'{a.shard}/out/orient.json') else {}
    recs = {}
    jf = os.path.join(a.shard, a.jsonl)
    if os.path.exists(jf):
        for l in open(jf):
            r = json.loads(l); recs[r['image']] = r
    ids, n_lab, n_ref = [], 0, 0
    for row in rows:
        p = row['page']; img = os.path.join(a.image_root, row['key']); r = recs.get(img)
        if r is None:
            from PIL import Image
            W, H = Image.open(img).size
            r = {'width': W, 'height': H, 'orientation': orient.get(p, 0), 'blocks': [], 'orphan_words': []}
        else: n_lab += 1
        page = {'id': p, 'image': img, 'width': r['width'], 'height': r['height'], 'orientation': r.get('orientation', 0),
                'doc_type': row.get('type', ''), 'doc_id': r.get('doc_id', ''), 'label_source': a.source if p and r.get('blocks') else 'none',
                'blocks': r['blocks'], 'orphan_words': r.get('orphan_words', []), 'tasks': r.get('tasks', [])}
        if r.get('exif_orientation_ignored'): page['exif_orientation_ignored'] = r['exif_orientation_ignored']
        if row.get('lro_label') and os.path.exists(row['lro_label']):
            page['ref'] = ref_layer(row['lro_label']); n_ref += 1
        json.dump(page, open(f'{a.data}/pages/{p}.json', 'w'), ensure_ascii=False)
        ids.append(p)
    ix_path = f'{a.data}/index.json'
    ix = json.load(open(ix_path)) if os.path.exists(ix_path) else {'sets': {}, 'roots': []}
    ix['sets'][a.set] = ids
    root = os.path.realpath(a.image_root)
    if root not in ix['roots']: ix['roots'].append(root)
    json.dump(ix, open(ix_path, 'w'), ensure_ascii=False, indent=1)
    print(f'{a.set}: {len(ids)} pages ({n_lab} with pseudo-labels, {n_ref} with the old human layout as reference) -> {a.data}')


if __name__ == '__main__':
    main()

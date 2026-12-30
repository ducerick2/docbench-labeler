#!/usr/bin/env python3
"""docbench-labeler: web tool to correct v2 document labels (blocks, reading order, content, tables).

Standard library only (Pillow optional, used to strip EXIF rotation from images that carry it).

    python3 server.py --data /path/to/labeler_data [--host 127.0.0.1] [--port 8765]

Data dir layout (built by tools/import_pipeline.py or tools/make_demo.py):
    index.json                    {"sets": {set: [page_id, ...]}, "roots": [allowed image dirs]}
    pages/<page_id>.json          pseudo label + meta (read-only)
    labels/<page_id>.json         human-corrected label (written by this server)
    labels/.history/<page_id>/    every saved revision
"""
import argparse, io, json, mimetypes, os, re, threading, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, unquote

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(HERE, 'static')
PID = re.compile(r'^[A-Za-z0-9_.-]{1,128}$')
STATUSES = ('todo', 'doing', 'done', 'skip')
LOCK_TTL = 600            # seconds a page counts as "open" by someone after their last heartbeat
LOCK = threading.Lock()   # serialises label writes


class Store:
    def __init__(self, root):
        self.root = os.path.abspath(root)
        self.index = json.load(open(os.path.join(self.root, 'index.json')))
        self.roots = [os.path.realpath(os.path.join(self.root, r)) if not os.path.isabs(r) else os.path.realpath(r)
                      for r in self.index.get('roots', ['images'])]
        os.makedirs(os.path.join(self.root, 'labels', '.history'), exist_ok=True)
        self.open_by = {}     # page_id -> (user, ts)
        self.meta = {}        # page_id -> small summary for the list view
        for s, ids in self.index['sets'].items():
            for p in ids:
                self.meta[p] = self._summary(p, s)

    def _summary(self, p, s):
        d = json.load(open(self.page_path(p)))
        return {'id': p, 'set': s, 'n_blocks': len(d['blocks']), 'n_pending': sum(1 for b in d['blocks'] if b.get('pending')),
                'has_ref': bool(d.get('ref')), 'doc_type': d.get('doc_type', '')}

    def page_path(self, p): return os.path.join(self.root, 'pages', f'{p}.json')
    def label_path(self, p): return os.path.join(self.root, 'labels', f'{p}.json')

    def label(self, p):
        f = self.label_path(p)
        return json.load(open(f)) if os.path.exists(f) else None

    def listing(self, s):
        out = []
        for p in self.index['sets'].get(s, []):
            m = dict(self.meta[p]); lab = self.label(p)
            m.update(status=lab['status'] if lab else 'todo', user=lab.get('user') if lab else None,
                     updated=lab.get('updated') if lab else None, rev=lab.get('rev', 0) if lab else 0)
            if lab: m['n_pending'] = sum(1 for b in lab['blocks'] if b.get('pending')); m['n_blocks'] = len(lab['blocks'])
            o = self.open_by.get(p)
            if o and time.time() - o[1] < LOCK_TTL: m['open_by'] = o[0]
            out.append(m)
        return out

    def save(self, p, body):
        with LOCK:
            cur = self.label(p); rev = cur.get('rev', 0) if cur else 0
            if int(body.get('base_rev', 0)) != rev and not body.get('force'):
                return 409, {'error': 'conflict', 'rev': rev, 'user': cur.get('user') if cur else None}
            if body.get('status') not in STATUSES: return 400, {'error': 'bad status'}
            blocks = body.get('blocks')
            if not isinstance(blocks, list): return 400, {'error': 'blocks must be a list'}
            for b in blocks:
                q = b.get('quad')
                if not (isinstance(q, list) and len(q) == 8 and all(isinstance(v, (int, float)) for v in q)):
                    return 400, {'error': 'every block needs quad[8]'}
            lab = {'id': p, 'set': self.meta[p]['set'], 'status': body['status'], 'user': str(body.get('user', ''))[:64],
                   'note': str(body.get('note', ''))[:2000], 'rev': rev + 1, 'updated': time.strftime('%Y-%m-%dT%H:%M:%S'),
                   'blocks': blocks}
            h = os.path.join(self.root, 'labels', '.history', p); os.makedirs(h, exist_ok=True)
            json.dump(lab, open(os.path.join(h, f'{rev + 1:05d}.json'), 'w'), ensure_ascii=False)
            tmp = self.label_path(p) + '.tmp'
            json.dump(lab, open(tmp, 'w'), ensure_ascii=False, indent=1); os.replace(tmp, self.label_path(p))
            return 200, {'rev': rev + 1, 'updated': lab['updated']}

    def image_file(self, p):
        d = json.load(open(self.page_path(p)))
        f = d['image'] if os.path.isabs(d['image']) else os.path.join(self.root, d['image'])
        rf = os.path.realpath(f)
        if not any(rf == r or rf.startswith(r + os.sep) for r in self.roots): return None, d
        return f, d


def make_handler(store):
    class H(BaseHTTPRequestHandler):
        server_version = 'docbench-labeler'

        def log_message(self, fmt, *a): pass

        def send(self, code, obj=None, raw=None, ctype='application/json; charset=utf-8', extra=None):
            data = raw if raw is not None else json.dumps(obj, ensure_ascii=False).encode()
            self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store' if ctype.startswith('application/json') else 'max-age=3600')
            for k, v in (extra or {}).items(): self.send_header(k, v)
            self.end_headers(); self.wfile.write(data)

        def body(self):
            n = int(self.headers.get('Content-Length', 0))
            return json.loads(self.rfile.read(n) or b'{}') if 0 < n < 50_000_000 else {}

        def do_GET(self):
            u = urlparse(self.path); path = unquote(u.path); q = parse_qs(u.query)
            if path == '/': path = '/index.html'
            if path.startswith('/api/'): return self.api_get(path, q)
            if path.startswith('/img/'):
                p = path[5:]
                if not PID.match(p) or p not in store.meta: return self.send(404, {'error': 'no page'})
                f, d = store.image_file(p)
                if not f or not os.path.exists(f): return self.send(404, {'error': 'image missing'})
                raw = open(f, 'rb').read(); ct = mimetypes.guess_type(f)[0] or 'image/jpeg'
                if d.get('exif_orientation_ignored'):        # labels live in the raw pixel frame: drop the EXIF rotation
                    try:
                        from PIL import Image
                        im = Image.open(io.BytesIO(raw)); b = io.BytesIO(); im.convert('RGB').save(b, 'JPEG', quality=92)
                        raw, ct = b.getvalue(), 'image/jpeg'
                    except Exception: pass
                return self.send(200, raw=raw, ctype=ct)
            f = os.path.realpath(os.path.join(STATIC, path.lstrip('/')))
            if not f.startswith(STATIC + os.sep) or not os.path.isfile(f): return self.send(404, {'error': 'not found'})
            ct = mimetypes.guess_type(f)[0] or 'application/octet-stream'
            if ct.startswith('text/') or ct.endswith('javascript'): ct += '; charset=utf-8'
            return self.send(200, raw=open(f, 'rb').read(), ctype=ct, extra={'Cache-Control': 'no-cache'})

        def api_get(self, path, q):
            if path == '/api/sets':
                out = {}
                for s in store.index['sets']:
                    c = {k: 0 for k in STATUSES}
                    for m in store.listing(s): c[m['status']] += 1
                    out[s] = {'total': len(store.index['sets'][s]), **c}
                return self.send(200, {'sets': out, 'classes': store.index.get('classes'), 'title': store.index.get('title', '')})
            if path == '/api/pages':
                return self.send(200, {'pages': store.listing(q.get('set', [''])[0])})
            m = re.match(r'^/api/page/([^/]+)$', path)
            if m and PID.match(m.group(1)) and m.group(1) in store.meta:
                p = m.group(1); d = json.load(open(store.page_path(p))); o = store.open_by.get(p)
                return self.send(200, {'page': d, 'label': store.label(p), 'summary': store.meta[p],
                                       'open_by': o[0] if o and time.time() - o[1] < LOCK_TTL else None})
            if path == '/api/export':
                s = q.get('set', [''])[0]; lines = []
                for p in store.index['sets'].get(s, []):
                    lab = store.label(p)
                    if lab and lab['status'] == 'done': lines.append(json.dumps(lab, ensure_ascii=False))
                return self.send(200, raw=('\n'.join(lines) + '\n').encode(), ctype='application/x-ndjson',
                                 extra={'Content-Disposition': f'attachment; filename="{s}_done.jsonl"'})
            return self.send(404, {'error': 'unknown api'})

        def do_POST(self):
            path = unquote(urlparse(self.path).path)
            m = re.match(r'^/api/page/([^/]+)/(save|open)$', path)
            if not (m and PID.match(m.group(1)) and m.group(1) in store.meta): return self.send(404, {'error': 'no page'})
            p, act = m.groups()
            try: b = self.body()
            except Exception: return self.send(400, {'error': 'bad json'})
            if act == 'open':
                o = store.open_by.get(p); other = o[0] if o and o[0] != b.get('user') and time.time() - o[1] < LOCK_TTL else None
                if not other: store.open_by[p] = (str(b.get('user', ''))[:64], time.time())
                return self.send(200, {'open_by': other})
            code, out = store.save(p, b)
            if code == 200: store.open_by[p] = (str(b.get('user', ''))[:64], time.time())
            return self.send(code, out)
    return H


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--data', required=True); ap.add_argument('--host', default='127.0.0.1'); ap.add_argument('--port', type=int, default=8765)
    a = ap.parse_args()
    store = Store(a.data)
    n = sum(len(v) for v in store.index['sets'].values())
    print(f'docbench-labeler: {n} pages in {len(store.index["sets"])} set(s) -> http://{a.host}:{a.port}/', flush=True)
    ThreadingHTTPServer((a.host, a.port), make_handler(store)).serve_forever()


if __name__ == '__main__':
    main()

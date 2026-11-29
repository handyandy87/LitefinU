# overrides/serve.py on a real socket: a good query is served with the overrides, a bad number
# in ?scale= or one of the millisecond settings is answered with 400.
import http.client
import os
import sys
import tempfile
import threading
import functools
import http.server

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'overrides'))
import serve

failed = 0


def check(name, ok):
    global failed
    print(('ok   ' if ok else 'FAIL ') + name)
    failed += 0 if ok else 1


with tempfile.TemporaryDirectory() as dist:
    with open(os.path.join(dist, 'index.html'), 'w') as f:
        f.write('<html><head></head><body></body></html>')
    serve.Handler.log_message = lambda *a: None
    handler = functools.partial(serve.Handler, directory=dist)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def get(path):
        c = http.client.HTTPConnection('127.0.0.1', server.server_address[1], timeout=5)
        try:
            c.request('GET', path)
            r = c.getresponse()
            return r.status, r.read().decode('utf-8', 'replace')
        except (http.client.HTTPException, OSError):
            return 0, ''
        finally:
            c.close()

    status, body = get('/?scale=1.5&nearbyTtl=5000')
    check('a good query is served with the overrides', status == 200 and '"uiScale": 1.5' in body and '"nearbyTtl": 5000' in body)
    for q in ('scale=x', 'scale=nan', 'scale=inf', 'nearbyTtl=x', 'nearbyRescan=1.5', 'wakeGap=abc'):
        status, _ = get('/?' + q)
        check('?' + q + ' answers 400', status == 400)
    status, _ = get('/?plain=1&scale=x')
    check('?plain=1 ignores the numbers', status == 200)
    status, _ = get('/?scale=2')
    check('the server is still up after the bad ones', status == 200)
    server.shutdown()

sys.exit(1 if failed else 0)

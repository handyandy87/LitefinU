#!/usr/bin/env python3
# Serves Litefin's built web app from a computer with the overrides in front of its own scripts, the
# way the app does when it loads the copy in its content. Point start.txt in the app's data folder at
# http://<this computer's address>:<port>/ to use it.
#
#   python3 serve.py [--dist DIR] [--port N] [--host ADDR] [--scale X] [--debug]
#   python3 serve.py --write-overrides FILE
#
# --dist is Litefin's dist/modern (default: web/src/dist/modern next to the app's sources). --scale
# is the picture size factor (see wiiu-layout.css); the default is 1. On the page's address,
# ?plain=1 leaves the overrides out, ?scale=X takes the place of --scale, ?hideExit=0 leaves the
# exit buttons as the app has them, ?sounds=1 plays the UI sounds whatever the Sounds row says and ?nativeHls=0 plays HLS through hls.js.
# ?nearbyTtl=MS and ?nearbyRescan=MS set how long a server stays in the server screen's list
# unheard and how often the screen scans again, and ?shareReadyMs=MS how long the Miiverse status box
# waits for the post screen. --write-overrides writes the overrides script as the page gets it, with
# the lockup inlined, and serves nothing; the app's build uses it for its copy.

import argparse
import base64
import functools
import http.server
import json
import math
import os
import re
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))


def read(name):
    with open(os.path.join(HERE, name), encoding='utf-8') as f:
        return f.read()


LOCKUP = os.path.join(HERE, 'card-lockup.png')
LOCKUP_SLOT = "'@LITEFINU_LOCKUP@'"


def overrides_script():
    # wiiu-overrides.js with the lockup as a data URI in its slot, for the share card's canvas.
    script = read('wiiu-overrides.js')
    with open(LOCKUP, 'rb') as f:
        uri = 'data:image/png;base64,' + base64.b64encode(f.read()).decode('ascii')
    if script.count(LOCKUP_SLOT) != 1:
        raise SystemExit('wiiu-overrides.js needs exactly one ' + LOCKUP_SLOT)
    return script.replace(LOCKUP_SLOT, "'" + uri + "'")


def injection(scale, debug, hide_exit=True, nearby=None, native_hls=True, sounds_forced=False):
    config = {'uiScale': scale}
    config.update(nearby or {})
    if not hide_exit:
        config['hideExit'] = False
    if not native_hls:
        config['nativeHls'] = False
    if sounds_forced:
        config['soundsForced'] = True
    if debug:
        config['debug'] = True
    return ('<style id="wiiu-layout">' + read('wiiu-layout.css') + '</style>'
            '<script>window.WIIU_OVERRIDES=' + json.dumps(config) + ';</script>'
            '<script>' + overrides_script() + '</script>')


NUMBER_KEYS = ('nearbyTtl', 'nearbyRescan', 'wakePoll', 'wakeTimeout', 'wakeGap', 'shareReadyMs')


def numbers(query, default_scale):
    # The scale and the millisecond settings from the query. ValueError names the one that isn't a number.
    scale = default_scale
    if 'scale' in query:
        try:
            scale = float(query['scale'][0])
        except ValueError:
            raise ValueError('scale')
        if not math.isfinite(scale):
            raise ValueError('scale')
    nearby = {}
    for k in NUMBER_KEYS:
        if k in query:
            try:
                nearby[k] = int(query[k][0])
            except ValueError:
                raise ValueError(k)
    return scale, nearby


class Handler(http.server.SimpleHTTPRequestHandler):
    scale = 1.0
    debug = False

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        if url.path not in ('/', '/index.html'):
            return super().do_GET()
        query = urllib.parse.parse_qs(url.query)
        with open(os.path.join(self.directory, 'index.html'), encoding='utf-8') as f:
            html = f.read()
        if query.get('plain') != ['1']:
            try:
                scale, nearby = numbers(query, self.scale)
            except ValueError as e:
                return self.send_error(400, 'bad number for ' + str(e))
            html = re.sub(r'<head[^>]*>', lambda m: m.group(0) + injection(scale, self.debug, query.get('hideExit') != ['0'], nearby, query.get('nativeHls') != ['0'], query.get('sounds') == ['1']), html, count=1, flags=re.I)
        body = html.encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        if self.path.split('?')[0] in ('/', '/index.html'):
            super().log_message(fmt, *args)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dist', default=os.path.join(HERE, '..', 'web', 'src', 'dist', 'modern'))
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--host', default='0.0.0.0')
    parser.add_argument('--scale', type=float, default=1.0)
    parser.add_argument('--debug', action='store_true')
    parser.add_argument('--write-overrides', metavar='FILE')
    args = parser.parse_args()
    if args.write_overrides:
        with open(args.write_overrides, 'w', encoding='utf-8') as f:
            f.write(overrides_script())
        return
    dist = os.path.abspath(args.dist)
    if not os.path.exists(os.path.join(dist, 'index.html')):
        sys.exit('no index.html in ' + dist + ', run fetch.sh first or pass --dist')
    Handler.scale = args.scale
    Handler.debug = args.debug
    handler = functools.partial(Handler, directory=dist)
    http.server.ThreadingHTTPServer((args.host, args.port), handler).serve_forever()


if __name__ == '__main__':
    main()

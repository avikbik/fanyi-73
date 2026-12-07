#!/usr/bin/env python3
"""Fanyi 73 offline starter for Linux and macOS: serves the app on this computer only
(http://localhost:7373) and opens it in the browser. Needs no internet. Press Ctrl+C to stop."""
import http.server, os, socketserver, sys, webbrowser
PORT = 7373
ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'site')
URL = f'http://localhost:{PORT}/fanyi-73/'
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.js': 'text/javascript',
                      '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.json': 'application/json'}
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def end_headers(self): self.send_header('Cache-Control', 'no-cache'); super().end_headers()
    def do_GET(self):
        if self.path in ('/', '/fanyi-73'): self.send_response(302); self.send_header('Location', URL); self.end_headers(); return
        super().do_GET()
    def log_message(self, *a): pass
class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True; allow_reuse_address = True
try: srv = S(('127.0.0.1', PORT), H)
except OSError: print('Fanyi 73 is already running.'); webbrowser.open(URL); sys.exit()
print(f'\n  Fanyi 73 is running at {URL}\n  Keep this window open while you use it. Press Ctrl+C to stop.\n')
if os.environ.get('FANYI_NO_BROWSER') != '1': webbrowser.open(URL)
try: srv.serve_forever()
except KeyboardInterrupt: pass

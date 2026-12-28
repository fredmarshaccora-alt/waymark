"""Serve site/ on this machine only, with room for several test phones at once."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Server(ThreadingHTTPServer):
    request_queue_size = 128


SITE = Path(__file__).parent.parent / "site"
Server(("127.0.0.1", 8791), partial(SimpleHTTPRequestHandler, directory=str(SITE))).serve_forever()

"""Serve the app on this computer only. Python's own command turns connections away when several phones ask at once."""
import functools
import http.server
from pathlib import Path


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        """Say nothing for each file sent."""


def make(port):
    return Server(("127.0.0.1", port), functools.partial(Quiet, directory=str(Path(__file__).parent.parent / "site")))


if __name__ == "__main__":
    make(8791).serve_forever()

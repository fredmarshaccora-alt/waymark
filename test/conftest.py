"""Serve the app for the length of the run, unless WAYMARK_URL points at one already online."""
import os
import threading

import pytest

import common
import serve


@pytest.fixture(scope="session", autouse=True)
def site():
    if "WAYMARK_URL" in os.environ:
        yield
        common.close()
        return
    server = serve.make(0)
    common.BASE = f"http://127.0.0.1:{server.server_port}/"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield
    common.close()
    server.shutdown()

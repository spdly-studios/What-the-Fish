"""Tiny local launcher for What the Fish!? (Python standard library only)."""

from __future__ import annotations

import argparse
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent / "public"


class GameHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, _format, *_args):
        # Keep the terminal useful while serving the game.
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Play What the Fish!? in your browser")
    parser.add_argument("--port", type=int, default=8000, help="local web server port (default: 8000)")
    parser.add_argument("--no-browser", action="store_true", help="print the address without opening a browser")
    args = parser.parse_args()

    server = ThreadingHTTPServer(("127.0.0.1", args.port), GameHandler)
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"\n  What the Fish!? is ready at {url}\n  Press Ctrl+C to close the game.\n", flush=True)
    if not args.no_browser:
        threading.Timer(0.65, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nThanks for playing!", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

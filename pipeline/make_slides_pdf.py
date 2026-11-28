#!/usr/bin/env python3
"""Make docs/slides/precinct-review-slides.pdf from docs/slides.html (one 16:9 page per slide).

Needs Playwright with Chromium:  pip install playwright && python3 -m playwright install chromium
"""
import http.server
import socketserver
import threading
from functools import partial
from pathlib import Path

from playwright.sync_api import sync_playwright

DOCS = Path(__file__).resolve().parent.parent / "docs"
OUT = DOCS / "slides" / "precinct-review-slides.pdf"


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    handler = partial(_Quiet, directory=str(DOCS))
    with socketserver.TCPServer(("127.0.0.1", 0), handler) as srv:
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            b = p.chromium.launch()
            page = b.new_page(viewport={"width": 1280, "height": 720})
            page.goto(f"http://127.0.0.1:{port}/slides.html")
            page.wait_for_load_state("networkidle")
            page.emulate_media(media="print", color_scheme="light")
            OUT.parent.mkdir(parents=True, exist_ok=True)
            page.pdf(path=str(OUT), width="13.333in", height="7.5in", print_background=True,
                     margin={"top": "0", "right": "0", "bottom": "0", "left": "0"})
            b.close()
        srv.shutdown()
    print(f"wrote {OUT} ({OUT.stat().st_size / 1e3:.0f} KB)")


if __name__ == "__main__":
    main()

#!/bin/sh
# macOS / Linux launcher: serves the game folder and opens the browser.
cd "$(dirname "$0")/game" || exit 1
PORT=8737
( sleep 1; (open "http://localhost:$PORT/" 2>/dev/null || xdg-open "http://localhost:$PORT/") ) &
exec python3 -m http.server "$PORT" --bind 127.0.0.1

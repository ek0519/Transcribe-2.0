"""In-memory WebSocket broadcaster for read-only subtitle subscribers (e.g. OBS)."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import WebSocket


class SubtitleBroadcaster:
    """Tracks connected subtitle viewers and fans out partial/final events."""

    def __init__(self) -> None:
        self._subscribers: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def subscribe(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._subscribers.add(websocket)

    async def unsubscribe(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._subscribers.discard(websocket)

    async def broadcast(self, payload: dict[str, Any]) -> None:
        async with self._lock:
            targets = list(self._subscribers)
        if not targets:
            return

        stale: list[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)

        if stale:
            async with self._lock:
                for ws in stale:
                    self._subscribers.discard(ws)

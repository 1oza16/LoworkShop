import threading
from queue import Queue


CHANNELS = frozenset({
    "album",
    "calendar",
    "database",
    "sheet",
    "sheets",
    "statistics"
})


class EventManager:
    def __init__(self):
        self._subscribers: dict[str, set[Queue[tuple[str, dict]]]] = {}
        self._lock = threading.Lock()

    def subscribe(self, channel: str) -> Queue[tuple[str, dict]]:
        subscriber = Queue()
        with self._lock:
            self._subscribers.setdefault(channel, set()).add(subscriber)
        return subscriber

    def unsubscribe(self, channel: str, subscriber: Queue[tuple[str, dict]]) -> None:
        with self._lock:
            subscribers = self._subscribers.get(channel)
            if subscribers is None:
                return

            subscribers.discard(subscriber)
            if not subscribers:
                self._subscribers.pop(channel)

    def notify(self, channel: str, event_name: str = "update", data: dict | None = None) -> None:
        payload = data or {}
        with self._lock:
            for subscriber in self._subscribers.get(channel, ()):
                subscriber.put((event_name, payload))


EVENT_MANAGER = EventManager()
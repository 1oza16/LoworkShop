import threading

from . import auth
from . import events

MAX_TAB_ID_LENGTH = 64
MAX_FIELD_LENGTH = 100
MAX_TYPING_FIELDS = 20

_lock = threading.Lock()
# sheet_uuid -> {tab_id: {"uuid", "name", "field", "typing"}}
_presence: dict[str, dict[str, dict]] = {}


def parse_tab_id(value):
    if not isinstance(value, str) or not 0 < len(value) <= MAX_TAB_ID_LENGTH:
        raise ValueError("La pestaña de la hoja no es válida.")
    return value


def parse_field(value):
    if value is None or value == "":
        return None
    if not isinstance(value, str) or len(value) > MAX_FIELD_LENGTH:
        raise ValueError("El campo de la hoja no es válido.")
    return value


def parse_typing(value):
    if value is None:
        return ()
    if not isinstance(value, list) or len(value) > MAX_TYPING_FIELDS:
        raise ValueError("Los campos en edición no son válidos.")
    return tuple(dict.fromkeys(parse_field(field) for field in value if field))


def join(sheet_uuid, tab_id, user, field=None, typing=()):
    with _lock:
        before = _snapshot_locked(sheet_uuid)
        _presence.setdefault(sheet_uuid, {})[tab_id] = {
            "uuid": user["uuid"],
            "name": user["name"],
            "field": field,
            "typing": typing
        }
        after = _snapshot_locked(sheet_uuid)
    _publish_if_changed(sheet_uuid, before, after)


def leave(sheet_uuid, tab_id):
    with _lock:
        before = _snapshot_locked(sheet_uuid)
        _remove_tab_locked(sheet_uuid, tab_id)
        after = _snapshot_locked(sheet_uuid)
    _publish_if_changed(sheet_uuid, before, after)


def list_users(sheet_uuid):
    with _lock:
        tabs = list(_presence.get(sheet_uuid, {}).values())

    # Un mismo usuario puede tener varias pestañas abiertas; se muestra una vez
    # con los campos en los que está escribiendo en cualquiera de ellas.
    users = {}
    for tab in tabs:
        entry = users.setdefault(
            tab["uuid"],
            {"name": tab["name"], "fields": [], "typing": []}
        )
        if tab["field"] and tab["field"] not in entry["fields"]:
            entry["fields"].append(tab["field"])
        for field in tab["typing"]:
            if field not in entry["typing"]:
                entry["typing"].append(field)

    return [
        {
            "uuid": user_uuid,
            "name": entry["name"],
            "profile_photo": auth.get_profile_photo_url(user_uuid),
            "fields": entry["fields"],
            "typing": entry["typing"]
        }
        for user_uuid, entry in users.items()
    ]


def _snapshot_locked(sheet_uuid):
    tabs = _presence.get(sheet_uuid, {}).values()
    users = frozenset((tab["uuid"], tab["name"]) for tab in tabs)
    fields = frozenset((tab["uuid"], tab["field"]) for tab in tabs if tab["field"])
    typing = frozenset(
        (tab["uuid"], field) for tab in tabs for field in tab["typing"]
    )
    return users, fields, typing


def _remove_tab_locked(sheet_uuid, tab_id):
    tabs = _presence.get(sheet_uuid)
    if tabs is None:
        return

    tabs.pop(tab_id, None)
    if not tabs:
        _presence.pop(sheet_uuid)


def _publish_if_changed(sheet_uuid, before, after):
    if before == after:
        return

    # Home/Sheets solo muestran avatares; los cambios de campo solo afectan a la hoja abierta.
    if before[0] != after[0]:
        events.EVENT_MANAGER.notify("sheets")
    events.EVENT_MANAGER.notify(
        "sheet",
        "sheet-presence",
        {"uuid": sheet_uuid, "presence": list_users(sheet_uuid)}
    )



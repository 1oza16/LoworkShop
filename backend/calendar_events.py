import sqlite3
from datetime import date, datetime, time, timezone
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
from zoneinfo import ZoneInfo

from backend import auth, database

CALENDAR_TIMEZONE = ZoneInfo("Europe/Madrid")
EVENT_TYPES = frozenset({"global", "shared", "private"})
MAX_TITLE_LENGTH = 200
MAX_DESCRIPTION_LENGTH = 5000


def _is_manager(user):
    return auth.has_permission(user, "database.manage")


def _parse_datetime(value, field, all_day):
    if not isinstance(value, str) or not value:
        raise ValueError(f"El campo {field} no es válido.")

    try:
        if all_day:
            if len(value) != 10:
                raise ValueError
            parsed_date = date.fromisoformat(value[:10])
            parsed = datetime.combine(parsed_date, time.min)
        else:
            if "T" not in value and " " not in value:
                raise ValueError
            parsed = datetime.fromisoformat(value)
            if parsed.tzinfo is not None:
                parsed = parsed.astimezone(CALENDAR_TIMEZONE).replace(
                    tzinfo=None
                )
            else:
                localized = parsed.replace(tzinfo=CALENDAR_TIMEZONE)
                round_trip = localized.astimezone(timezone.utc).astimezone(
                    CALENDAR_TIMEZONE
                )
                if round_trip.replace(tzinfo=None) != parsed:
                    raise ValueError
    except (TypeError, ValueError) as error:
        raise ValueError(
            f"El campo {field} no contiene una fecha válida de España."
        ) from error

    return parsed.replace(microsecond=0)


def _format_datetime(value, all_day):
    if all_day:
        return value.date().isoformat()
    return value.isoformat(timespec="seconds")


def _parse_event_data(data, existing_type=None):
    if not isinstance(data, dict):
        raise ValueError("Los datos del evento no son válidos.")

    title = data.get("title")
    if not isinstance(title, str) or not title.strip():
        raise ValueError("El título del evento es obligatorio.")
    title = title.strip()
    if len(title) > MAX_TITLE_LENGTH:
        raise ValueError("El título no puede superar los 200 caracteres.")

    description = data.get("description", "")
    if not isinstance(description, str):
        raise ValueError("La descripción del evento no es válida.")
    description = description.strip()
    if len(description) > MAX_DESCRIPTION_LENGTH:
        raise ValueError("La descripción no puede superar los 5000 caracteres.")

    all_day = data.get("allDay", False)
    if not isinstance(all_day, bool):
        raise ValueError("El indicador de día completo no es válido.")

    event_type = data.get("event_type", existing_type)
    if not isinstance(event_type, str) or event_type not in EVENT_TYPES:
        raise ValueError("El tipo de evento no es válido.")

    start = _parse_datetime(data.get("start"), "inicio", all_day)
    end = _parse_datetime(data.get("end"), "fin", all_day)
    if end <= start:
        raise ValueError("La fecha de fin debe ser posterior al inicio.")

    sheet_uuid = data.get("sheet_uuid") or None
    if sheet_uuid is not None and (
        not isinstance(sheet_uuid, str) or not sheet_uuid.strip()
    ):
        raise ValueError("La ficha vinculada no es válida.")

    return {
        "title": title,
        "description": description,
        "start_datetime": start.isoformat(timespec="seconds"),
        "end_datetime": end.isoformat(timespec="seconds"),
        "all_day": int(all_day),
        "event_type": event_type,
        "sheet_uuid": sheet_uuid
    }


def _assigned_users(data):
    user_uuids = data.get("user_uuids", [])
    if (
        not isinstance(user_uuids, list)
        or any(not isinstance(user_uuid, str) for user_uuid in user_uuids)
    ):
        raise ValueError("La lista de trabajadores asignados no es válida.")

    return list(dict.fromkeys(user_uuid.strip() for user_uuid in user_uuids))


def _validate_references(connection, event_data, user_uuids):
    if event_data["sheet_uuid"] is not None:
        sheet_record = connection.execute(
            "SELECT 1 FROM sheets WHERE uuid = ?",
            (event_data["sheet_uuid"],)
        ).fetchone()
        if sheet_record is None:
            raise ValueError("La ficha seleccionada no existe.")

    if user_uuids:
        placeholders = ",".join("?" for _ in user_uuids)
        records = connection.execute(
            f"""
            SELECT uuid
            FROM users
            WHERE uuid IN ({placeholders})
              AND (
                  LOWER(TRIM(user_type)) = 'jefe'
                  OR (
                      LOWER(TRIM(user_type)) = 'trabajador'
                      AND LOWER(TRIM(CAST(user_status AS TEXT))) IN
                          ('1', 'true', 'yes')
                  )
              )
            """,
            user_uuids
        ).fetchall()
        if len(records) != len(user_uuids):
            raise ValueError(
                "La selección incluye trabajadores inexistentes o inactivos."
            )


def _can_manage_event(user, event, target_type=None):
    is_manager = _is_manager(user)
    is_creator = event["creator_uuid"] == user.get("uuid")
    existing_allowed = (
        is_creator
        if event["event_type"] == "private"
        else is_manager
    )
    target_type = target_type or event["event_type"]
    target_allowed = (
        is_creator or is_manager
        if target_type == "private"
        else is_manager
    )
    return existing_allowed and target_allowed


def _get_event(connection, event_uuid):
    return connection.execute(
        "SELECT * FROM calendar_events WHERE uuid = ?",
        (event_uuid,)
    ).fetchone()


def _load_calendar_events(connection, user, start, end):
    is_manager = _is_manager(user)
    records = connection.execute(
        """
        SELECT event.*
        FROM calendar_events AS event
        WHERE event.start_datetime < ?
          AND event.end_datetime > ?
          AND (
              event.event_type = 'global'
              OR (
                  event.event_type = 'shared'
                  AND (
                      ? = 1
                      OR event.creator_uuid = ?
                      OR EXISTS (
                          SELECT 1
                          FROM calendar_event_users AS assigned
                          WHERE assigned.event_uuid = event.uuid
                            AND assigned.user_uuid = ?
                      )
                  )
              )
              OR (
                  event.event_type = 'private'
                  AND event.creator_uuid = ?
              )
          )
        ORDER BY event.start_datetime, event.title
        """,
        (
            end.isoformat(timespec="seconds"),
            start.isoformat(timespec="seconds"),
            int(is_manager),
            user["uuid"],
            user["uuid"],
            user["uuid"]
        )
    ).fetchall()

    result = []
    for record in records:
        assigned_users = connection.execute(
            """
            SELECT assigned.user_uuid, users.name
            FROM calendar_event_users AS assigned
            LEFT JOIN users ON users.uuid = assigned.user_uuid
            WHERE assigned.event_uuid = ?
            ORDER BY assigned.user_uuid
            """,
            (record["uuid"],)
        ).fetchall()
        all_day = bool(record["all_day"])
        editable = _can_manage_event(user, record)
        result.append({
            "id": record["uuid"],
            "title": record["title"],
            "start": _format_datetime(
                datetime.fromisoformat(record["start_datetime"]),
                all_day
            ),
            "end": _format_datetime(
                datetime.fromisoformat(record["end_datetime"]),
                all_day
            ),
            "allDay": all_day,
            "editable": editable,
            "extendedProps": {
                "description": record["description"],
                "event_type": record["event_type"],
                "canEdit": editable,
                "creator_uuid": record["creator_uuid"],
                "user_uuids": [
                    assigned["user_uuid"] for assigned in assigned_users
                ],
                "user_names": {
                    assigned["user_uuid"]: assigned["name"]
                    for assigned in assigned_users
                    if assigned["name"]
                },
                "sheet_uuid": record["sheet_uuid"]
            }
        })
    return result


def api_get_events(handler):
    user = getattr(handler, "authenticated_user", None)
    if not isinstance(user, dict):
        return handler.send_json(
            401,
            {"ok": False, "error": "La sesión no es válida."}
        )

    query = parse_qs(urlsplit(handler.path).query)
    try:
        start = _parse_datetime(query.get("start", [None])[0], "inicio", False)
        end = _parse_datetime(query.get("end", [None])[0], "fin", False)
        if end <= start:
            raise ValueError("El rango de fechas no es válido.")

        connection = database.connect()
        try:
            result = _load_calendar_events(connection, user, start, end)
        finally:
            connection.close()
        return handler.send_json(200, result)
    except ValueError as error:
        return handler.send_json(400, {"ok": False, "error": str(error)})
    except (sqlite3.Error, OSError) as error:
        print("ERROR CONSULTANDO EVENTOS DEL CALENDARIO:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": "No se pudieron cargar los eventos."}
        )


def api_get_calendar_workers(handler):
    user = getattr(handler, "authenticated_user", None)
    if not isinstance(user, dict):
        return handler.send_json(
            401,
            {"ok": False, "error": "La sesión no es válida."}
        )
    if not _is_manager(user):
        return handler.send_json(
            403,
            {"ok": False, "error": "Solo un jefe puede asignar trabajadores."}
        )

    connection = None
    try:
        connection = database.connect()
        workers = connection.execute(
            """
            SELECT uuid, name
            FROM users
            WHERE LOWER(TRIM(user_type)) = 'jefe' OR
                  LOWER(TRIM(user_type)) = 'trabajador' 
                AND LOWER(TRIM(CAST(user_status AS TEXT))) IN
                  ('1', 'true', 'yes')
            ORDER BY name COLLATE NOCASE
            """
        ).fetchall()
        return handler.send_json(
            200,
            [{
                "uuid": worker["uuid"],
                "name": worker["name"],
                "profile_photo": auth.get_profile_photo_url(worker["uuid"])
            } for worker in workers]
        )
    except (sqlite3.Error, OSError) as error:
        print("ERROR CONSULTANDO TRABAJADORES DEL CALENDARIO:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": "No se pudieron cargar los trabajadores."}
        )
    finally:
        if connection is not None:
            connection.close()


def api_create_event(handler):
    user = getattr(handler, "authenticated_user", None)
    if not isinstance(user, dict):
        return handler.send_json(
            401,
            {"ok": False, "error": "La sesión no es válida."}
        )

    try:
        data = handler.read_json()
        event_data = _parse_event_data(data)
        is_manager = _is_manager(user)
        if event_data["event_type"] != "private" and not is_manager:
            return handler.send_json(
                403,
                {"ok": False, "error": "Solo un jefe puede crear este evento."}
            )

        user_uuids = (
            _assigned_users(data)
            if event_data["event_type"] == "shared"
            else []
        )
        if event_data["event_type"] == "shared" and not user_uuids:
            raise ValueError(
                "Asigna al menos un trabajador al evento personalizado."
            )

        connection = database.connect()
        try:
            _validate_references(connection, event_data, user_uuids)
            event_uuid = str(uuid4())
            now = datetime.now(timezone.utc).isoformat(timespec="seconds")
            with connection:
                connection.execute(
                    """
                    INSERT INTO calendar_events (
                        uuid, title, description, start_datetime,
                        end_datetime, all_day, event_type, creator_uuid,
                        sheet_uuid, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event_uuid,
                        event_data["title"],
                        event_data["description"],
                        event_data["start_datetime"],
                        event_data["end_datetime"],
                        event_data["all_day"],
                        event_data["event_type"],
                        user["uuid"],
                        event_data["sheet_uuid"],
                        now,
                        now,
                    )
                )
                connection.executemany(
                    """
                    INSERT INTO calendar_event_users (event_uuid, user_uuid)
                    VALUES (?, ?)
                    """,
                    [(event_uuid, user_uuid) for user_uuid in user_uuids]
                )
            return handler.send_json(
                201,
                {"ok": True, "uuid": event_uuid}
            )
        finally:
            connection.close()
    except ValueError as error:
        return handler.send_json(400, {"ok": False, "error": str(error)})
    except (sqlite3.Error, OSError) as error:
        print("ERROR CREANDO EVENTO DEL CALENDARIO:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": "No se pudo guardar el evento."}
        )


def api_update_event(handler):
    user = getattr(handler, "authenticated_user", None)
    if not isinstance(user, dict):
        return handler.send_json(
            401,
            {"ok": False, "error": "La sesión no es válida."}
        )

    try:
        data = handler.read_json()
        event_uuid = data.get("uuid") if isinstance(data, dict) else None
        if not isinstance(event_uuid, str) or not event_uuid:
            raise ValueError("El evento que se va a editar no es válido.")

        connection = database.connect()
        try:
            event = _get_event(connection, event_uuid)
            if event is None:
                return handler.send_json(
                    404,
                    {"ok": False, "error": "El evento ya no existe."}
                )
            event_data = _parse_event_data(data, event["event_type"])
            if not _can_manage_event(
                user,
                event,
                event_data["event_type"]
            ):
                return handler.send_json(
                    403,
                    {"ok": False, "error": "No puedes editar este evento."}
                )

            user_uuids = (
                _assigned_users(data)
                if event_data["event_type"] == "shared"
                else []
            )
            if event_data["event_type"] == "shared" and not user_uuids:
                raise ValueError(
                    "Asigna al menos un trabajador al evento personalizado."
                )
            _validate_references(connection, event_data, user_uuids)
            now = datetime.now(timezone.utc).isoformat(timespec="seconds")
            with connection:
                connection.execute(
                    """
                    UPDATE calendar_events
                    SET title = ?, description = ?, start_datetime = ?,
                        end_datetime = ?, all_day = ?, event_type = ?,
                        sheet_uuid = ?, updated_at = ?
                    WHERE uuid = ?
                    """,
                    (
                        event_data["title"],
                        event_data["description"],
                        event_data["start_datetime"],
                        event_data["end_datetime"],
                        event_data["all_day"],
                        event_data["event_type"],
                        event_data["sheet_uuid"],
                        now,
                        event_uuid,
                    )
                )
                connection.execute(
                    "DELETE FROM calendar_event_users WHERE event_uuid = ?",
                    (event_uuid,)
                )
                connection.executemany(
                    """
                    INSERT INTO calendar_event_users (event_uuid, user_uuid)
                    VALUES (?, ?)
                    """,
                    [(event_uuid, user_uuid) for user_uuid in user_uuids]
                )
            return handler.send_json(200, {"ok": True})
        finally:
            connection.close()
    except ValueError as error:
        return handler.send_json(400, {"ok": False, "error": str(error)})
    except (sqlite3.Error, OSError) as error:
        print("ERROR ACTUALIZANDO EVENTO DEL CALENDARIO:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": "No se pudo actualizar el evento."}
        )


def api_delete_event(handler):
    user = getattr(handler, "authenticated_user", None)
    if not isinstance(user, dict):
        return handler.send_json(
            401,
            {"ok": False, "error": "La sesión no es válida."}
        )

    try:
        data = handler.read_json()
        event_uuid = data.get("uuid") if isinstance(data, dict) else None
        if not isinstance(event_uuid, str) or not event_uuid:
            raise ValueError("El evento que se va a borrar no es válido.")

        connection = database.connect()
        try:
            event = _get_event(connection, event_uuid)
            if event is None:
                return handler.send_json(
                    404,
                    {"ok": False, "error": "El evento ya no existe."}
                )
            if not _can_manage_event(user, event):
                return handler.send_json(
                    403,
                    {"ok": False, "error": "No puedes borrar este evento."}
                )
            with connection:
                connection.execute(
                    "DELETE FROM calendar_events WHERE uuid = ?",
                    (event_uuid,)
                )
            return handler.send_json(200, {"ok": True})
        finally:
            connection.close()
    except ValueError as error:
        return handler.send_json(400, {"ok": False, "error": str(error)})
    except (sqlite3.Error, OSError) as error:
        print("ERROR BORRANDO EVENTO DEL CALENDARIO:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": "No se pudo borrar el evento."}
        )

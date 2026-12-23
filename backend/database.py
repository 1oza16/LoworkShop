import sqlite3
from threading import Lock
from uuid import uuid4
from urllib.parse import parse_qs, urlsplit

import bcrypt

from core import filesystem

DATABASE_PATH = filesystem.ROOT / "database" / "loworkshop.db"
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_BYTES = 72
SENSITIVE_COLUMNS = {
    "password"
}
INTERNAL_TABLES = frozenset({
    "auth_sessions",
    "calendar_events",
    "calendar_event_users"
})
SCHEMA_LOCK = Lock()

record_queries = {
    "models": """
        SELECT models.*, brands.name AS brand_name
        FROM models
        LEFT JOIN brands ON brands.uuid = models.brand_uuid
    """,
    "sheets": """
        SELECT
            sheets.*,
            clients.name AS client_name,
            models.name AS model_name,
            brands.name AS brand_name
        FROM sheets
        LEFT JOIN clients ON clients.uuid = sheets.client_uuid
        LEFT JOIN models ON models.uuid = sheets.model_uuid
        LEFT JOIN brands ON brands.uuid = models.brand_uuid
    """
}


def connect():
    if not DATABASE_PATH.is_file():
        raise FileNotFoundError(
            f"No se encontró la base de datos: {DATABASE_PATH}"
        )

    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        with SCHEMA_LOCK:
            connection.execute(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS users_name_unique
                ON users(TRIM(name))
                """
            )
            _create_internal_tables(connection)
        connection.commit()
        return connection
    except Exception:
        connection.rollback()
        connection.close()
        raise


def _create_internal_tables(connection):
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS auth_sessions (
            token TEXT PRIMARY KEY,
            user_uuid TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            FOREIGN KEY (user_uuid) REFERENCES users(uuid)
                ON DELETE CASCADE
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS calendar_events (
            uuid TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            start_datetime TEXT NOT NULL,
            end_datetime TEXT NOT NULL,
            all_day BOOLEAN NOT NULL DEFAULT 0,
            event_type TEXT NOT NULL
                CHECK (event_type IN ('global', 'shared', 'private')),
            creator_uuid TEXT NOT NULL,
            sheet_uuid TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (creator_uuid) REFERENCES users(uuid)
                ON DELETE CASCADE,
            FOREIGN KEY (sheet_uuid) REFERENCES sheets(uuid)
                ON DELETE SET NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS calendar_event_users (
            event_uuid TEXT NOT NULL,
            user_uuid TEXT NOT NULL,
            PRIMARY KEY (event_uuid, user_uuid),
            FOREIGN KEY (event_uuid) REFERENCES calendar_events(uuid)
                ON DELETE CASCADE,
            FOREIGN KEY (user_uuid) REFERENCES users(uuid)
                ON DELETE CASCADE
        )
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS calendar_events_range
        ON calendar_events(start_datetime, end_datetime)
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS calendar_event_users_user
        ON calendar_event_users(user_uuid, event_uuid)
        """
    )


def _quote_identifier(name):
    return '"' + name.replace('"', '""') + '"'


def _encode_password(password):
    if not isinstance(password, str):
        raise ValueError("La contraseña no es válida.")

    encoded = password.encode("utf-8")
    if len(encoded) > MAX_PASSWORD_BYTES:
        raise ValueError(
            "La contraseña no puede superar los 72 bytes en UTF-8."
        )
    return encoded


def _hash_password(password):
    return bcrypt.hashpw(
        _encode_password(password),
        bcrypt.gensalt()
    ).decode("ascii")


def hash_password(password):
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(
            "La contraseña debe tener al menos 8 caracteres."
        )
    return _hash_password(password)


def verify_password(password, password_hash):
    if not isinstance(password, str) or not isinstance(password_hash, str):
        raise ValueError("La contraseña o su hash no son válidos.")

    try:
        encoded_hash = password_hash.encode("ascii")
    except UnicodeEncodeError as error:
        raise ValueError("El hash de la contraseña no es válido.") from error

    return bcrypt.checkpw(
        _encode_password(password),
        encoded_hash
    )


def _get_table_schema(connection, table_name):
    table = connection.execute(
        """
        SELECT name
        FROM sqlite_master
        WHERE type = 'table' AND name = ?
        """,
        (table_name,)
    ).fetchone()

    if (
        not table
        or table_name.startswith("sqlite_")
        or table_name in INTERNAL_TABLES
    ):
        raise ValueError("La tabla indicada no existe.")

    rows = connection.execute(
        f"PRAGMA table_info({_quote_identifier(table_name)})"
    ).fetchall()

    return [
        {
            "name": row["name"],
            "type": row["type"],
            "primaryKey": row["pk"] > 0,
            "notNull": bool(row["notnull"]),
            "default": row["dflt_value"]
        }
        for row in rows
    ]


def get_tables():
    connection = connect()

    try:
        tables = connection.execute(
            """
            SELECT name
            FROM sqlite_master
            WHERE type = 'table'
            ORDER BY name
            """
        ).fetchall()

        result = []
        for row in tables:
            name = row["name"]
            if name.startswith("sqlite_") or name in INTERNAL_TABLES:
                continue

            count = connection.execute(
                f"SELECT COUNT(*) FROM {_quote_identifier(name)}"
            ).fetchone()[0]
            result.append({
                "name": name,
                "count": count
            })

        return result
    finally:
        connection.close()


def get_table_schema(table_name):
    connection = connect()

    try:
        return _get_table_schema(connection, table_name)
    finally:
        connection.close()


def _add_profile_photo(table_name, record):
    if table_name != "users":
        return record
    # Import local: auth.py ya importa este módulo.
    from backend import auth
    record["profile_photo"] = auth.get_profile_photo_url(record["uuid"])
    return record


def get_table_records(table_name):
    connection = connect()

    try:
        columns = _get_table_schema(connection, table_name)
        query = record_queries.get(
            table_name,
            f"SELECT * FROM {_quote_identifier(table_name)}"
        )
        records = connection.execute(query).fetchall()

        return {
            "columns": columns,
            "records": [
                _add_profile_photo(table_name, {
                    key: value
                    for key, value in dict(record).items()
                    if key.lower() not in SENSITIVE_COLUMNS
                })
                for record in records
            ]
        }
    finally:
        connection.close()


def _validate_record_data(schema, record_data):
    if not isinstance(record_data, dict):
        raise ValueError("Los datos del registro no son válidos.")

    columns = {column["name"] for column in schema}
    unknown_columns = set(record_data) - columns
    if unknown_columns:
        raise ValueError("El registro contiene columnas no válidas.")


def create_record(table_name, record_data):
    connection = connect()

    try:
        schema = _get_table_schema(connection, table_name)
        _validate_record_data(schema, record_data)
        data = dict(record_data)

        if table_name == "users":
            username = data.get("name")
            if not isinstance(username, str) or not username.strip():
                raise ValueError("El nombre de usuario no es válido.")
            data["name"] = username.strip()
            duplicate = connection.execute(
                """
                SELECT 1
                FROM users
                WHERE TRIM(name) = TRIM(?) COLLATE BINARY
                LIMIT 1
                """,
                (data["name"],)
            ).fetchone()
            if duplicate:
                raise ValueError("Ese nombre de usuario ya existe.")
            data["password"] = hash_password(data.get("password"))

        if any(column["name"] == "uuid" for column in schema):
            if not data.get("uuid"):
                data["uuid"] = str(uuid4())

        if not data:
            raise ValueError("No se han indicado datos para el registro.")

        columns = list(data)
        column_names = ", ".join(
            _quote_identifier(column) for column in columns
        )
        placeholders = ", ".join("?" for _ in columns)
        connection.execute(
            f"""
            INSERT INTO {_quote_identifier(table_name)}
                ({column_names})
            VALUES ({placeholders})
            """,
            [data[column] for column in columns]
        )
        connection.commit()
    finally:
        connection.close()


def _get_primary_key(schema, pk_column):
    primary_keys = [
        column["name"]
        for column in schema
        if column["primaryKey"]
    ]

    if len(primary_keys) != 1 or pk_column != primary_keys[0]:
        raise ValueError("La clave primaria indicada no es válida.")

    return primary_keys[0]


def update_record(table_name, pk_col, pk_value, record_data):
    connection = connect()

    try:
        schema = _get_table_schema(connection, table_name)
        pk_column = _get_primary_key(schema, pk_col)
        _validate_record_data(schema, record_data)
        data = dict(record_data)

        if table_name == "users" and "password" in data:
            password = data["password"]
            if password in (None, ""):
                del data["password"]
            else:
                data["password"] = hash_password(password)

        if not data:
            if (
                table_name == "users"
                and "password" in record_data
                and record_data["password"] in (None, "")
            ):
                return connection.execute(
                    f"""
                    SELECT 1
                    FROM {_quote_identifier(table_name)}
                    WHERE {_quote_identifier(pk_column)} = ?
                    """,
                    (pk_value,)
                ).fetchone() is not None
            raise ValueError("No se han indicado cambios para el registro.")

        assignments = ", ".join(
            f"{_quote_identifier(column)} = ?"
            for column in data
        )
        cursor = connection.execute(
            f"""
            UPDATE {_quote_identifier(table_name)}
            SET {assignments}
            WHERE {_quote_identifier(pk_column)} = ?
            """,
            [*data.values(), pk_value]
        )
        connection.commit()

        if cursor.rowcount == 0:
            return False

        return True
    finally:
        connection.close()


def delete_record(table_name, pk_col, pk_value):
    connection = connect()

    try:
        schema = _get_table_schema(connection, table_name)
        pk_column = _get_primary_key(schema, pk_col)
        cursor = connection.execute(
            f"""
            DELETE FROM {_quote_identifier(table_name)}
            WHERE {_quote_identifier(pk_column)} = ?
            """,
            (pk_value,)
        )
        connection.commit()
        return cursor.rowcount > 0
    finally:
        connection.close()


def _read_json(handler):
    data = handler.read_json()
    if not isinstance(data, dict):
        raise ValueError("El cuerpo de la solicitud no es válido.")
    return data


def _send_database_error(handler, error, action):
    if isinstance(error, ValueError):
        return handler.send_json(
            400,
            {"ok": False, "error": str(error)}
        )

    if isinstance(error, sqlite3.IntegrityError):
        return handler.send_json(
            409,
            {
                "ok": False,
                "conflict": True,
                "error": (
                    "No se puede completar la operación por una "
                    "restricción de integridad."
                )
            }
        )

    print(f"ERROR {action} REGISTRO DE BASE DE DATOS:", error)
    return handler.send_json(
        500,
        {
            "ok": False,
            "error": f"No se pudo completar la operación: {action}."
        }
    )


def api_get_tables(handler):
    try:
        return handler.send_json(
            200,
            {"tables": get_tables()}
        )
    except (ValueError, sqlite3.Error, OSError) as error:
        return _send_database_error(handler, error, "listar tablas")


def api_get_records(handler):
    try:
        table_values = parse_qs(urlsplit(handler.path).query).get("table")
        if not table_values or not table_values[0]:
            raise ValueError("Falta indicar la tabla.")

        table_name = table_values[0]
        result = get_table_records(table_name)
        return handler.send_json(
            200,
            {
                "table": table_name,
                **result
            }
        )
    except (ValueError, sqlite3.Error, OSError) as error:
        return _send_database_error(handler, error, "consultar")


def api_create_record(handler):
    try:
        data = _read_json(handler)
        table_name = data.get("table")
        if not isinstance(table_name, str) or not table_name:
            raise ValueError("Falta indicar la tabla.")

        create_record(table_name, data.get("data"))
        return handler.send_json(200, {"ok": True})
    except (ValueError, sqlite3.Error, OSError) as error:
        return _send_database_error(handler, error, "crear")


def api_update_record(handler):
    try:
        data = _read_json(handler)
        table_name = data.get("table")
        if not isinstance(table_name, str) or not table_name:
            raise ValueError("Falta indicar la tabla.")

        updated = update_record(
            table_name,
            data.get("pkCol"),
            data.get("pkValue"),
            data.get("data")
        )
        if not updated:
            return handler.send_json(
                404,
                {"ok": False, "error": "El registro no existe."}
            )

        return handler.send_json(200, {"ok": True})
    except (ValueError, sqlite3.Error, OSError) as error:
        return _send_database_error(handler, error, "actualizar")


def api_delete_record(handler):
    try:
        data = _read_json(handler)
        table_name = data.get("table")
        if not isinstance(table_name, str) or not table_name:
            raise ValueError("Falta indicar la tabla.")

        deleted = delete_record(
            table_name,
            data.get("pkCol"),
            data.get("pkValue")
        )
        if not deleted:
            return handler.send_json(
                404,
                {"ok": False, "error": "El registro no existe."}
            )

        return handler.send_json(200, {"ok": True})
    except (ValueError, sqlite3.Error, OSError) as error:
        return _send_database_error(handler, error, "eliminar")
import base64
import binascii
import ipaddress
import os
import re
import socket
import sqlite3
from datetime import datetime, timedelta, timezone
from http.cookies import CookieError, SimpleCookie
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import (
    HTTPRedirectHandler,
    ProxyHandler,
    Request,
    build_opener
)
from uuid import UUID, uuid4

from backend import database
from core import filesystem

SESSION_COOKIE_NAME = "session_id"
SESSION_DURATION_SECONDS = 86400
PROFILE_IMAGE_MAX_BYTES = 5 * 1024 * 1024
PROFILE_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
PROFILE_IMAGE_DIRECTORY = filesystem.PROFILES
DATABASE_LOOKUP_TABLES = frozenset({
    "clients",
    "sheets",
    "brands",
    "models"
})

MANAGER_PERMISSIONS = frozenset({
    "view.home",
    "view.sheets",
    "view.album",
    "view.calendar",
    "view.statistics",
    "view.database",
    "view.settings",
    "sheet.read",
    "sheet.pdf",
    "sheet.clear",
    "sheet.create",
    "sheet.edit",
    "sheet.delete",
    "profile.email",
    "profile.password",
    "profile.photo",
    "album.read",
    "album.add",
    "album.folders",
    "album.rename",
    "album.delete",
    "database.manage"
})

WORKER_PERMISSIONS = frozenset({
    "view.home",
    "view.sheets",
    "view.album",
    "view.calendar",
    "view.settings",
    "sheet.read",
    "sheet.create",
    "sheet.edit",
    "profile.email",
    "profile.password",
    "profile.photo",
    "album.read",
    "album.add",
    "album.folders",
    "album.rename",
    "database.lookup"
})

ROLE_PERMISSIONS = {
    "jefe": MANAGER_PERMISSIONS,
    "trabajador": WORKER_PERMISSIONS
}

PROFILE_IMAGE_DOWNLOAD_TIMEOUT = 10
PROFILE_EMAIL_PATTERN = re.compile(
    r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+"
    r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?",
    re.IGNORECASE
)


class _ProfileImageRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, new_url):
        _validate_profile_image_url(new_url)
        return super().redirect_request(
            request,
            file,
            code,
            message,
            headers,
            new_url
        )


def _now():
    return datetime.now(timezone.utc)


def _is_active(value):
    return str(value).strip().lower() in {"1", "true", "yes"}


def permissions_for_role(role):
    normalized_role = str(role or "").strip().casefold()
    return ROLE_PERMISSIONS.get(normalized_role, frozenset())


def has_permission(user, permission):
    if not isinstance(user, dict):
        return False
    return permission in permissions_for_role(user.get("user_type"))


def _normalize_profile_email(value):
    if not isinstance(value, str):
        raise ValueError("Introduce una dirección de correo válida.")

    email = value.strip().casefold()
    if "@" not in email:
        raise ValueError("Introduce una dirección de correo válida.")

    local_part = email.rsplit("@", 1)[0]
    if (
        len(email) > 254
        or len(local_part) > 64
        or local_part.startswith(".")
        or local_part.endswith(".")
        or ".." in local_part
        or PROFILE_EMAIL_PATTERN.fullmatch(email) is None
    ):
        raise ValueError("Introduce una dirección de correo válida.")

    return email


def can_read_database_table(user, table_name):
    if has_permission(user, "view.database"):
        return True

    return (
        has_permission(user, "database.lookup")
        and str(table_name or "").strip().casefold()
        in DATABASE_LOOKUP_TABLES
    )


def _public_user(record):
    user_uuid = record["uuid"]
    return {
        "uuid": user_uuid,
        "name": record["name"],
        "user_type": record["user_type"],
        "permissions": sorted(permissions_for_role(record["user_type"])),
        "email": record["email"] or "",
        "profile_photo": get_profile_photo_url(user_uuid)
    }


def get_profile_photo_url(user_uuid):
    for extension in (".png", ".jpg", ".jpeg", ".webp"):
        image_path = PROFILE_IMAGE_DIRECTORY / f"{user_uuid}{extension}"
        if image_path.is_file():
            return (
                f"/img/profiles/{user_uuid}{extension}"
                f"?v={image_path.stat().st_mtime_ns}"
            )
    return None


def _decode_profile_image(image):
    if not isinstance(image, dict):
        raise ValueError("Selecciona un archivo de imagen válido.")

    if image.get("origen") == "url":
        return _download_profile_image(image.get("valor"))

    if image.get("origen") != "base64":
        raise ValueError("Selecciona un archivo de imagen válido.")

    extension = str(image.get("extension", "")).lower()
    encoded_image = image.get("valor")
    max_encoded_length = ((PROFILE_IMAGE_MAX_BYTES + 2) // 3) * 4
    if (
        extension not in PROFILE_IMAGE_EXTENSIONS
        or not isinstance(encoded_image, str)
        or not encoded_image
        or len(encoded_image) > max_encoded_length
    ):
        raise ValueError("La imagen debe ser JPG, PNG o WebP de hasta 5 MB.")

    try:
        image_bytes = base64.b64decode(encoded_image, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError("El archivo de imagen no es válido.") from error

    if len(image_bytes) > PROFILE_IMAGE_MAX_BYTES:
        raise ValueError("La imagen no puede superar los 5 MB.")

    valid_signature = {
        ".jpg": image_bytes.startswith(b"\xff\xd8\xff"),
        ".jpeg": image_bytes.startswith(b"\xff\xd8\xff"),
        ".png": image_bytes.startswith(b"\x89PNG\r\n\x1a\n"),
        ".webp": (
            len(image_bytes) >= 12
            and image_bytes[:4] == b"RIFF"
            and image_bytes[8:12] == b"WEBP"
        )
    }[extension]
    if not valid_signature:
        raise ValueError("El contenido no coincide con el formato de imagen.")

    return extension, image_bytes


def _validate_profile_image_url(url):
    if not isinstance(url, str) or len(url) > 2048:
        raise ValueError("La URL de la imagen no es válida.")

    try:
        parsed_url = urlsplit(url)
        port = parsed_url.port
    except ValueError as error:
        raise ValueError("La URL de la imagen no es válida.") from error

    if (
        parsed_url.scheme not in {"http", "https"}
        or not parsed_url.hostname
        or parsed_url.username is not None
        or parsed_url.password is not None
        or port not in {
            None,
            80 if parsed_url.scheme == "http" else 443
        }
    ):
        raise ValueError("La URL debe apuntar a una imagen en un host público.")

    hostname = parsed_url.hostname
    port = port or (443 if parsed_url.scheme == "https" else 80)
    try:
        try:
            addresses = {ipaddress.ip_address(hostname)}
        except ValueError:
            addresses = {
                ipaddress.ip_address(address[4][0].split("%")[0])
                for address in socket.getaddrinfo(
                    hostname,
                    port,
                    type=socket.SOCK_STREAM
                )
            }
    except (OSError, ValueError) as error:
        raise ValueError("No se pudo validar el host de la imagen.") from error

    if not addresses or any(not address.is_global for address in addresses):
        raise ValueError("La URL debe apuntar a un host público.")

    return parsed_url.geturl()


def _download_profile_image(url):
    validated_url = _validate_profile_image_url(url)
    request = Request(
        validated_url,
        headers={
            "Accept": "image/jpeg,image/png,image/webp",
            "User-Agent": "LoworkShop"
        }
    )
    opener = build_opener(
        ProxyHandler({}),
        _ProfileImageRedirectHandler()
    )

    try:
        with opener.open(
            request,
            timeout=PROFILE_IMAGE_DOWNLOAD_TIMEOUT
        ) as response:
            _validate_profile_image_url(response.geturl())
            content_length = response.headers.get("Content-Length")
            if content_length:
                try:
                    content_length = int(content_length)
                except ValueError as error:
                    raise ValueError(
                        "La respuesta de la URL no es válida."
                    ) from error
                if content_length > PROFILE_IMAGE_MAX_BYTES:
                    raise ValueError("La imagen no puede superar los 5 MB.")
            image_bytes = response.read(PROFILE_IMAGE_MAX_BYTES + 1)
    except ValueError:
        raise
    except (URLError, OSError, TimeoutError) as error:
        raise ValueError("No se pudo descargar la imagen desde esa URL.") from error

    if len(image_bytes) > PROFILE_IMAGE_MAX_BYTES:
        raise ValueError("La imagen no puede superar los 5 MB.")

    if image_bytes.startswith(b"\xff\xd8\xff"):
        extension = ".jpg"
    elif image_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        extension = ".png"
    elif (
        len(image_bytes) >= 12
        and image_bytes[:4] == b"RIFF"
        and image_bytes[8:12] == b"WEBP"
    ):
        extension = ".webp"
    else:
        raise ValueError("La URL no contiene una imagen JPG, PNG o WebP válida.")

    return extension, image_bytes


def _get_user_by_name(connection, username):
    records = connection.execute(
        """
        SELECT uuid, name, user_type, password,
               email, user_status
        FROM users
        WHERE name = ? COLLATE BINARY
        LIMIT 2
        """,
        (username,)
    ).fetchall()
    if len(records) != 1:
        return None

    record = records[0]
    return record if _is_active(record["user_status"]) else None


def authenticate(username, password):
    if not isinstance(username, str) or not isinstance(password, str):
        return None

    connection = database.connect()
    try:
        record = _get_user_by_name(connection, username.strip())
        if not record:
            return None

        try:
            if not database.verify_password(password, record["password"]):
                return None
        except ValueError:
            return None

        return _public_user(record)
    finally:
        connection.close()


def create_session(user_uuid):
    now = _now()
    token = str(uuid4())
    created_at = now.isoformat()
    expires_at = (
        now + timedelta(seconds=SESSION_DURATION_SECONDS)
    ).isoformat()

    connection = database.connect()
    try:
        with connection:
            connection.execute(
                "DELETE FROM auth_sessions WHERE expires_at <= ?",
                (created_at,)
            )
            existing = connection.execute(
                "SELECT 1 FROM auth_sessions WHERE user_uuid = ?",
                (user_uuid,)
            ).fetchone()
            if existing:
                connection.execute(
                    """
                    UPDATE auth_sessions
                    SET token = ?, created_at = ?, expires_at = ?
                    WHERE user_uuid = ?
                    """,
                    (token, created_at, expires_at, user_uuid)
                )
            else:
                connection.execute(
                    """
                    INSERT INTO auth_sessions
                        (token, user_uuid, created_at, expires_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (token, user_uuid, created_at, expires_at)
                )
        return token
    finally:
        connection.close()


def get_session(token):
    if not token:
        return None

    now = _now().isoformat()
    connection = database.connect()
    try:
        record = connection.execute(
            """
            SELECT users.uuid, users.name, users.user_type,
                   users.email, users.user_status,
                   auth_sessions.expires_at
            FROM auth_sessions
            JOIN users ON users.uuid = auth_sessions.user_uuid
            WHERE auth_sessions.token = ?
            """,
            (token,)
        ).fetchone()
        if not record:
            return None

        if record["expires_at"] <= now or not _is_active(
            record["user_status"]
        ):
            with connection:
                connection.execute(
                    "DELETE FROM auth_sessions WHERE token = ?",
                    (token,)
                )
            return None

        return _public_user(record)
    finally:
        connection.close()


def delete_session(token):
    if not token:
        return

    connection = database.connect()
    try:
        with connection:
            connection.execute(
                "DELETE FROM auth_sessions WHERE token = ?",
                (token,)
            )
    finally:
        connection.close()


def get_cookie_token(handler):
    cookies = SimpleCookie()
    try:
        cookies.load(handler.headers.get("Cookie", ""))
    except CookieError:
        return None

    cookie = cookies.get(SESSION_COOKIE_NAME)
    return cookie.value if cookie else None


def _make_cookie(value, max_age):
    cookies = SimpleCookie()
    cookies[SESSION_COOKIE_NAME] = value
    cookie = cookies[SESSION_COOKIE_NAME]
    cookie["path"] = "/"
    cookie["max-age"] = str(max_age)
    cookie["httponly"] = True
    cookie["samesite"] = "Lax"
    return cookie.OutputString()


def session_cookie(token):
    return _make_cookie(token, SESSION_DURATION_SECONDS)


def expired_session_cookie():
    return _make_cookie("", 0)


def api_login(handler):
    try:
        data = handler.read_json()
        if not isinstance(data, dict):
            return handler.send_json(
                400,
                {"ok": False, "error": "Los datos de acceso no son válidos."}
            )

        user = authenticate(data.get("username"), data.get("password"))
        if not user:
            return handler.send_json(
                401,
                {"ok": False, "error": "Usuario o contraseña incorrectos."}
            )

        token = create_session(user["uuid"])
        return handler.send_json(
            200,
            {"ok": True, "user": user},
            {"Set-Cookie": session_cookie(token)}
        )
    except ValueError:
        return handler.send_json(
            400,
            {"ok": False, "error": "Los datos de acceso no son válidos."}
        )
    except (sqlite3.Error, OSError) as error:
        return _send_auth_error(handler, error, "iniciar sesión")


def api_logout(handler):
    try:
        delete_session(get_cookie_token(handler))
        return handler.send_json(
            200,
            {"ok": True},
            {"Set-Cookie": expired_session_cookie()}
        )
    except (sqlite3.Error, OSError) as error:
        return _send_auth_error(handler, error, "cerrar sesión")


def api_get_session(handler):
    try:
        user = get_session(get_cookie_token(handler))
        return handler.send_json(
            200,
            {"authenticated": user is not None, "user": user}
        )
    except (sqlite3.Error, OSError) as error:
        return _send_auth_error(handler, error, "consultar sesión")


def api_save_profile_photo(handler):
    temporary_path = None
    try:
        user = getattr(handler, "authenticated_user", None)
        if not isinstance(user, dict):
            return handler.send_json(
                401,
                {"ok": False, "error": "La sesión no es válida."}
            )

        data = handler.read_json()
        image = data.get("image") if isinstance(data, dict) else None
        extension, image_bytes = _decode_profile_image(image)

        try:
            user_uuid = str(UUID(str(user.get("uuid", ""))))
        except (ValueError, AttributeError) as error:
            raise ValueError("No se pudo identificar al usuario.") from error

        PROFILE_IMAGE_DIRECTORY.mkdir(parents=True, exist_ok=True)
        destination = PROFILE_IMAGE_DIRECTORY / f"{user_uuid}{extension}"
        temporary_path = PROFILE_IMAGE_DIRECTORY / f".{uuid4()}.tmp"
        temporary_path.write_bytes(image_bytes)
        os.replace(temporary_path, destination)
        temporary_path = None

        for old_extension in PROFILE_IMAGE_EXTENSIONS:
            old_path = PROFILE_IMAGE_DIRECTORY / f"{user_uuid}{old_extension}"
            if old_path != destination and old_path.is_file():
                old_path.unlink()

        return handler.send_json(
            200,
            {
                "ok": True,
                "profile_photo": get_profile_photo_url(user_uuid)
            }
        )
    except ValueError as error:
        return handler.send_json(
            400,
            {"ok": False, "error": str(error)}
        )
    except (binascii.Error, OSError, sqlite3.Error) as error:
        print("ERROR GUARDANDO FOTO DE PERFIL:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": "No se pudo guardar la foto de perfil."}
        )
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()


def api_delete_profile_photo(handler):
    try:
        user = getattr(handler, "authenticated_user", None)
        if not isinstance(user, dict):
            return handler.send_json(
                401,
                {"ok": False, "error": "La sesión no es válida."}
            )

        try:
            user_uuid = str(UUID(str(user.get("uuid", ""))))
        except (ValueError, AttributeError) as error:
            raise ValueError("No se pudo identificar al usuario.") from error

        for extension in PROFILE_IMAGE_EXTENSIONS:
            image_path = PROFILE_IMAGE_DIRECTORY / f"{user_uuid}{extension}"
            if image_path.is_file():
                image_path.unlink()

        return handler.send_json(
            200,
            {"ok": True, "profile_photo": None}
        )
    except ValueError as error:
        return handler.send_json(
            400,
            {"ok": False, "error": str(error)}
        )
    except (OSError, sqlite3.Error) as error:
        print("ERROR ELIMINANDO FOTO DE PERFIL:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": "No se pudo eliminar la foto de perfil."}
        )


def api_update_profile_email(handler):
    try:
        user = getattr(handler, "authenticated_user", None)
        if not isinstance(user, dict):
            return handler.send_json(
                401,
                {"ok": False, "error": "La sesión no es válida."}
            )

        data = handler.read_json()
        if not isinstance(data, dict):
            return handler.send_json(
                400,
                {"ok": False, "error": "Los datos del correo no son válidos."}
            )

        email = _normalize_profile_email(data.get("email"))
        try:
            user_uuid = str(UUID(str(user.get("uuid", ""))))
        except (ValueError, AttributeError) as error:
            raise ValueError("No se pudo identificar al usuario.") from error

        connection = database.connect()
        try:
            duplicate = connection.execute(
                """
                SELECT 1
                FROM users
                WHERE email = ? COLLATE NOCASE
                    AND uuid != ?
                LIMIT 1
                """,
                (email, user_uuid)
            ).fetchone()
            if duplicate:
                return handler.send_json(
                    409,
                    {
                        "ok": False,
                        "error": "Ese correo ya está asociado a otra cuenta."
                    }
                )

            with connection:
                cursor = connection.execute(
                    """
                    UPDATE users
                    SET email = ?
                    WHERE uuid = ?
                    """,
                    (email, user_uuid)
                )
            if cursor.rowcount != 1:
                return handler.send_json(
                    404,
                    {"ok": False, "error": "No se encontró el perfil."}
                )
        except sqlite3.IntegrityError:
            return handler.send_json(
                409,
                {
                    "ok": False,
                    "error": "Ese correo ya está asociado a otra cuenta."
                }
            )
        finally:
            connection.close()

        return handler.send_json(
            200,
            {"ok": True, "email": email}
        )
    except ValueError as error:
        return handler.send_json(
            400,
            {"ok": False, "error": str(error)}
        )
    except (sqlite3.Error, OSError) as error:
        return _send_auth_error(handler, error, "actualizar correo")


def api_change_profile_password(handler):
    try:
        user = getattr(handler, "authenticated_user", None)
        if not isinstance(user, dict):
            return handler.send_json(
                401,
                {"ok": False, "error": "La sesión no es válida."}
            )

        data = handler.read_json()
        if not isinstance(data, dict):
            return handler.send_json(
                400,
                {
                    "ok": False,
                    "error": "Los datos de la contraseña no son válidos."
                }
            )

        current_password = data.get("current_password")
        if not isinstance(current_password, str) or not current_password:
            return handler.send_json(
                400,
                {"ok": False, "error": "Introduce la contraseña actual."}
            )

        try:
            user_uuid = str(UUID(str(user.get("uuid", ""))))
        except (ValueError, AttributeError) as error:
            raise ValueError("No se pudo identificar al usuario.") from error

        connection = database.connect()
        try:
            record = connection.execute(
                "SELECT password FROM users WHERE uuid = ?",
                (user_uuid,)
            ).fetchone()
            if not record:
                return handler.send_json(
                    404,
                    {"ok": False, "error": "No se encontró el perfil."}
                )

            try:
                current_password_matches = database.verify_password(
                    current_password,
                    record["password"]
                )
            except ValueError:
                current_password_matches = False

            if not current_password_matches:
                return handler.send_json(
                    400,
                    {
                        "ok": False,
                        "error": "La contraseña actual no es correcta."
                    }
                )

            password_hash = database.hash_password(
                data.get("new_password")
            )
            with connection:
                cursor = connection.execute(
                    "UPDATE users SET password = ? WHERE uuid = ?",
                    (password_hash, user_uuid)
                )
            if cursor.rowcount != 1:
                return handler.send_json(
                    404,
                    {"ok": False, "error": "No se encontró el perfil."}
                )
        finally:
            connection.close()

        return handler.send_json(200, {"ok": True})
    except ValueError as error:
        return handler.send_json(
            400,
            {"ok": False, "error": str(error)}
        )
    except (sqlite3.Error, OSError) as error:
        return _send_auth_error(handler, error, "actualizar contraseña")


def _send_auth_error(handler, error, action):
    print(f"ERROR AL {action.upper()}:", error)
    return handler.send_json(
        500,
        {"ok": False, "error": f"No se pudo {action}."}
    )

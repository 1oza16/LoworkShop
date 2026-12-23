import http.server
import io
import json
import os
import posixpath
import re
import sqlite3
from pathlib import PurePosixPath
from queue import Empty
from urllib.parse import parse_qsl, unquote, urlencode, urljoin, urlsplit, urlunsplit

from backend import auth
from backend import sheet
from backend import album
from backend import views
from backend import database
from backend import statistics
from backend import events
from backend import calendar_events

LEGACY_STATIC_PATHS = (
    ("/notas", "/sheets/html"),
    ("/pdf", "/sheets/pdf"),
    ("/fotos_coches", "/storage/album"),
    ("/img/profiles", "/storage/profiles")
)


class LoworkShopHandler(http.server.SimpleHTTPRequestHandler):
    stream_heartbeat_seconds = 15
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript"
    }

    def end_headers(self):
        request_path = self._normalized_request_path()
        if (
            request_path.startswith("/pdf/")
            or request_path.startswith("/sheets/pdf/")
        ) and getattr(self, "authenticated_user", None):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def translate_path(self, path):
        parsed_path = urlsplit(path)
        request_path = parsed_path.path

        for legacy_path, storage_path in LEGACY_STATIC_PATHS:
            if (
                request_path == legacy_path
                or request_path.startswith(f"{legacy_path}/")
            ):
                translated_path = (
                    storage_path + request_path[len(legacy_path):]
                )
                path = urlunsplit((
                    "",
                    "",
                    translated_path,
                    parsed_path.query,
                    parsed_path.fragment
                ))
                break

        return super().translate_path(path)

    def send_head(self):
        request_path = urlsplit(self.path).path
        if request_path != "/" and not request_path.lower().endswith(".html"):
            return super().send_head()

        if request_path == "/":
            file_path = self.translate_path("index.html")
        else:
            file_path = self.translate_path(request_path)

        try:
            with open(file_path, "rb") as html_file:
                html = html_file.read().decode("utf-8")
        except FileNotFoundError:
            self.send_error(404, "File not found")
            return None

        html = re.sub(
            r"""(?P<prefix>\b(?:href|src)\s*=\s*)(?P<quote>["'])(?P<url>.*?)(?P=quote)""",
            lambda match: (
                match.group("prefix")
                + self._version_static_asset(
                    match.group("url"),
                    request_path
                )
            ),
            html,
            flags=re.IGNORECASE
        )
        body = html.encode("utf-8")

        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Last-Modified", self.date_time_string(os.path.getmtime(file_path)))
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.end_headers()
        return io.BytesIO(body)

    def _version_static_asset(self, asset_url, html_path):
        parsed_url = urlsplit(asset_url)
        extension = os.path.splitext(parsed_url.path)[1].lower()
        if parsed_url.scheme or parsed_url.netloc or extension not in (".css", ".js"):
            return f'"{asset_url}"'

        asset_path = urlsplit(urljoin(html_path, asset_url)).path
        asset_file = self.translate_path(asset_path)
        if not os.path.isfile(asset_file):
            return f'"{asset_url}"'

        query = [
            (key, value)
            for key, value in parse_qsl(parsed_url.query, keep_blank_values=True)
            if key != "v"
        ]
        query.append(("v", str(os.path.getmtime(asset_file))))
        versioned_url = urlunsplit((
            parsed_url.scheme,
            parsed_url.netloc,
            parsed_url.path,
            urlencode(query),
            parsed_url.fragment
        ))
        return f'"{versioned_url}"'

    def do_GET(self):
        request_path = self._normalized_request_path()
        if not self._authorize_request(request_path, "GET"):
            return

        if request_path == "/api/auth/session":
            return auth.api_get_session(self)
        if request_path.startswith("/api/stream/"):
            channel = unquote(request_path[len("/api/stream/"):])
            return self._serve_event_stream(channel)
        if request_path == "/api/statistics/data":
            return statistics.api_get_statistics_data(self)
        if request_path == "/api/events":
            return calendar_events.api_get_events(self)
        if request_path == "/api/calendar/workers":
            return calendar_events.api_get_calendar_workers(self)
        if request_path == "/api/database/records":
            return database.api_get_records(self)
        if self.path.startswith("/api/get-sheet/"):
            return sheet.api_get_sheet(self)
        if self.path.startswith("/api/get-sheet-state/"):
            return sheet.api_get_sheet_state(self)
        if self.path.startswith("/api/get-sheet-content/"):
            return sheet.api_get_sheet_content(self)
        if self.path.startswith("/api/get-image/"):
            return album.api_get_image(self)
        if self.path.startswith("/api/get-cover/"):
            return album.api_get_cover(self)
        if self.path.startswith("/api/get-view/"):
            return views.api_get_view(self)
        
    
        endpoint = GET_ENDPOINTS.get(self.path)

        if endpoint:
            return endpoint(self)
        
        return super().do_GET()

    def do_HEAD(self):
        if not self._authorize_request(
            self._normalized_request_path(),
            "HEAD"
        ):
            return
        return super().do_HEAD()

    def do_POST(self):
        return self._dispatch_mutation(POST_ENDPOINTS, "POST")

    def do_PUT(self):
        return self._dispatch_mutation(PUT_ENDPOINTS, "PUT")

    def do_DELETE(self):
        return self._dispatch_mutation(DELETE_ENDPOINTS, "DELETE")

    def _dispatch_mutation(self, endpoints, method):
        request_path = self._normalized_request_path()
        if not self._is_same_origin_request():
            return self.send_json(
                403,
                {"ok": False, "error": "La solicitud no es válida."}
            )

        if request_path not in {"/api/auth/login", "/api/auth/logout"}:
            if not self._authorize_request(request_path, method):
                return

        route = endpoints.get(request_path)
        if route is None:
            self.send_error(404, "Ruta no encontrada")
            return

        endpoint, channels = route
        self._mutation_channels = channels
        try:
            return endpoint(self)
        finally:
            del self._mutation_channels

    def _normalized_request_path(self):
        request_path = unquote(urlsplit(self.path).path).replace("\\", "/")
        return posixpath.normpath("/" + request_path.lstrip("/"))

    def _is_public_path(self, request_path):
        return (
            request_path == "/login.html"
            or request_path.startswith("/assets/")
            or (
                request_path.startswith("/img/")
                and not (
                    request_path == "/img/profiles"
                    or request_path.startswith("/img/profiles/")
                )
            )
        )

    def _is_forbidden_path(self, request_path):
        if request_path.startswith("/api/"):
            return False

        path = PurePosixPath(request_path)
        forbidden_directories = {
            ".git",
            ".venv",
            "__pycache__",
            "backend",
            "build",
            "config",
            "core",
            "dist",
            "mobile",
            "runtime"
        }
        forbidden_suffixes = {
            ".db",
            ".env",
            ".py",
            ".pyc",
            ".spec",
            ".sqlite",
            ".sqlite3"
        }
        return (
            any(part.lower() in forbidden_directories for part in path.parts)
            or (len(path.parts) > 1 and path.parts[1].lower() == "database")
            or path.suffix.lower() in forbidden_suffixes
            or any(part.startswith(".") for part in path.parts[1:])
        )

    def _required_permission(self, method, request_path):
        if method in {"GET", "HEAD"}:
            if request_path.startswith("/api/get-view/"):
                return f"view.{request_path[len('/api/get-view/'):]}"

            if request_path.startswith("/views/"):
                view_path = PurePosixPath(request_path)
                if view_path.suffix.lower() == ".html":
                    return f"view.{view_path.stem}"
                return "view.invalid"

            if request_path == "/views":
                return "view.invalid"
            if any(
                request_path == prefix
                or request_path.startswith(f"{prefix}/")
                for prefix in ("/notas", "/sheets/html")
            ):
                return "sheet.read"
            if any(
                request_path == prefix
                or request_path.startswith(f"{prefix}/")
                for prefix in ("/pdf", "/sheets/pdf")
            ):
                return "sheet.pdf"
            if any(
                request_path == prefix
                or request_path.startswith(f"{prefix}/")
                for prefix in ("/fotos_coches", "/storage/album")
            ):
                return "album.read"
            if any(
                request_path == prefix
                or request_path.startswith(f"{prefix}/")
                for prefix in ("/img/profiles", "/storage/profiles")
            ):
                return "profile.photo"

            if request_path.startswith("/api/stream/"):
                channel = request_path[len("/api/stream/"):]
                return {
                    "sheets": "sheet.read",
                    "sheet": "sheet.read",
                    "album": "album.read",
                    "statistics": "view.statistics",
                    "database": "view.database",
                    "calendar": "view.calendar"
                }.get(channel, "stream.invalid")

            if request_path == "/api/database/records":
                return "database.records"

            if request_path == "/api/statistics/data":
                return "view.statistics"
            if request_path in {"/api/events", "/api/calendar/workers"}:
                return "view.calendar"
            if request_path == "/api/database/tables":
                return "view.database"
            if request_path in {
                "/api/get-cars-index",
                "/api/get-covers-index"
            }:
                return "album.read"
            if request_path == "/api/list-sheets":
                return "sheet.read"
            if request_path.startswith((
                "/api/get-sheet/",
                "/api/get-sheet-state/",
                "/api/get-sheet-content/"
            )):
                return "sheet.read"
            if (
                request_path.startswith("/api/get-image/")
                or request_path.startswith("/api/get-cover/")
            ):
                return "album.read"

        mutation_permissions = {
            "POST": {
                "/api/create-sheet": "sheet.create",
                "/api/save-sheet": "sheet.edit",
                "/api/update-sheet-metadata": "sheet.edit",
                "/api/delete-sheet": "sheet.delete",
                "/api/sheet-presence/join": "sheet.read",
                "/api/sheet-presence/leave": "sheet.read",
                "/api/profile/email": "profile.email",
                "/api/profile/password": "profile.password",
                "/api/profile/photo": "profile.photo",
                "/api/save-photo": "album.add",
                "/api/delete-image": "album.delete",
                "/api/create-album-folder": "album.folders",
                "/api/database/record": "database.manage",
                "/api/events": "view.calendar"
            },
            "PUT": {
                "/api/save-cover": "album.add",
                "/api/rename-album-item": "album.rename",
                "/api/database/record": "database.manage",
                "/api/events": "view.calendar"
            },
            "DELETE": {
                "/api/profile/photo": "profile.photo",
                "/api/delete-cover": "album.delete",
                "/api/delete-album-folder": "album.delete",
                "/api/database/record": "database.manage",
                "/api/events": "view.calendar"
            }
        }
        return mutation_permissions.get(method, {}).get(
            request_path,
            "api.unmapped" if request_path.startswith("/api/") else None
        )

    def _authorize_request(self, request_path, method="GET"):
        if self._is_forbidden_path(request_path):
            self.send_error(404, "File not found")
            return False
        if (
            self._is_public_path(request_path)
            or request_path == "/api/auth/session"
        ):
            return True

        try:
            user = auth.get_session(auth.get_cookie_token(self))
        except (sqlite3.Error, OSError) as error:
            print("ERROR VALIDANDO LA SESIÓN:", error)
            if request_path.startswith("/api/"):
                self.send_json(
                    500,
                    {"ok": False, "error": "No se pudo validar la sesión."}
                )
            else:
                self.send_error(500, "No se pudo validar la sesión.")
            return False

        if not user:
            if request_path.startswith("/api/"):
                self.send_json(
                    401,
                    {"ok": False, "error": "La sesión ha caducado o no es válida."}
                )
            else:
                self.send_response(303)
                self.send_header("Location", "/login.html")
                self.send_header("Content-Length", "0")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
            return False

        permission = self._required_permission(method, request_path)
        if permission == "database.records":
            table_values = parse_qsl(
                urlsplit(self.path).query,
                keep_blank_values=True
            )
            table_name = next(
                (value for key, value in table_values if key == "table"),
                ""
            )
            allowed = auth.can_read_database_table(user, table_name)
        elif permission is None:
            allowed = not (
                request_path.startswith("/api/")
                or request_path == "/views"
                or request_path.startswith("/views/")
            )
        else:
            allowed = auth.has_permission(user, permission)

        if allowed:
            self.authenticated_user = user
            return True
        if request_path.startswith("/api/"):
            self.send_json(
                403,
                {"ok": False, "error": "No tienes permiso para esta acción."}
            )
        else:
            self.send_error(403, "No tienes permiso para esta acción.")
        return False

    def _is_same_origin_request(self):
        origin = self.headers.get("Origin")
        host = self.headers.get("Host")
        if not origin or not host:
            return False

        parsed_origin = urlsplit(origin)
        return (
            parsed_origin.scheme in {"http", "https"}
            and parsed_origin.netloc.casefold() == host.casefold()
        )

    def _serve_event_stream(self, channel):
        if channel not in events.CHANNELS:
            self.send_error(404, "Canal no encontrado")
            return

        subscriber = events.EVENT_MANAGER.subscribe(channel)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "keep-alive")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            while True:
                try:
                    event_name, payload = subscriber.get(
                        timeout=self.stream_heartbeat_seconds
                    )
                    data = json.dumps(payload, ensure_ascii=False)
                    message = f"event: {event_name}\ndata: {data}\n\n"
                except Empty:
                    message = ": keep-alive\n\n"

                self.wfile.write(message.encode("utf-8"))
                self.wfile.flush()
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass
        finally:
            events.EVENT_MANAGER.unsubscribe(channel, subscriber)

    # Herramientas JSON
    def send_json(self, code, data, headers=None):

        body = json.dumps(
            data,
            ensure_ascii=False
        ).encode("utf-8")

        self.send_response(code)
        self.send_header(
            "Content-Type",
            "application/json; charset=utf-8"
        )
        self.send_header(
            "Content-Length",
            str(len(body))
        )
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()

        self.wfile.write(body)
        if 200 <= code < 300:
            for channel in getattr(self, "_mutation_channels", ()):
                events.EVENT_MANAGER.notify(channel)

    def read_json(self):
        content_length = int(self.headers.get("Content-Length", 0))
        data = self.rfile.read(content_length)
        return json.loads(data)
    
    def log_message(self, format, *args):
        pass

SHEET_CHANNELS = ("sheets", "database", "statistics")
DATABASE_CHANNELS = ("database", "statistics")
ALBUM_CHANNELS = ("album",)


# Diccionario con los endpoints
GET_ENDPOINTS = {
        "/api/get-cars-index": album.api_get_cars_index,
        "/api/get-covers-index": album.api_get_covers_index,
        "/api/list-sheets": sheet.api_list_sheets,
        "/api/database/tables": database.api_get_tables,
    }

POST_ENDPOINTS = {
        "/api/auth/login": (auth.api_login, ()),
        "/api/auth/logout": (auth.api_logout, ()),
        "/api/profile/email": (auth.api_update_profile_email, ()),
        "/api/profile/password": (auth.api_change_profile_password, ()),
        "/api/profile/photo": (auth.api_save_profile_photo, ()),
        "/api/create-sheet": (sheet.api_create_sheet, SHEET_CHANNELS),
        "/api/save-sheet": (sheet.api_save_sheet, SHEET_CHANNELS),
        "/api/update-sheet-metadata": (sheet.api_update_sheet_metadata, SHEET_CHANNELS),
        "/api/delete-sheet": (sheet.api_delete_sheet, SHEET_CHANNELS),
        "/api/sheet-presence/join": (sheet.api_join_sheet_presence, ()),
        "/api/sheet-presence/leave": (sheet.api_leave_sheet_presence, ()),
        "/api/save-photo": (album.api_save_photo, ALBUM_CHANNELS),
        "/api/delete-image": (album.api_delete_image, ALBUM_CHANNELS),
        "/api/create-album-folder": (album.api_create_album_folder, ALBUM_CHANNELS),
        "/api/database/record": (database.api_create_record, DATABASE_CHANNELS),
        "/api/events": (calendar_events.api_create_event, ("calendar",)),
    }

PUT_ENDPOINTS = {
        "/api/save-cover": (album.api_save_cover, ALBUM_CHANNELS),
        "/api/rename-album-item": (album.api_rename_album_item, ALBUM_CHANNELS),
        "/api/database/record": (database.api_update_record, DATABASE_CHANNELS),
        "/api/events": (calendar_events.api_update_event, ("calendar",)),
    }

DELETE_ENDPOINTS = {
        "/api/profile/photo": (auth.api_delete_profile_photo, ()),
        "/api/delete-cover": (album.api_delete_cover, ALBUM_CHANNELS),
        "/api/delete-album-folder": (album.api_delete_album_folder, ALBUM_CHANNELS),
        "/api/database/record": (database.api_delete_record, DATABASE_CHANNELS),
        "/api/events": (calendar_events.api_delete_event, ("calendar",)),
    }
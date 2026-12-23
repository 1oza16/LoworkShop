import asyncio
import base64
import binascii
import json
import os
import re
import socket
import tempfile
import sys
from pathlib import Path

import flet as ft

sys.path.insert(
    0,
    str(Path(__file__).resolve().parent / "vendor" / "flet_webview_python"),
)
from flet_webview import WebView

DISCOVERY_PORT = 9999
DISCOVERY_MESSAGE = "LOWORKSHOP_DISCOVER"
DEFAULT_PORT = 8000
PDF_COMMAND_PREFIX = "LOWORKSHOP_PDF:"
SYSTEM_BARS_PREFIX = "LOWORKSHOP_THEME:"
HEX_COLOR_PATTERN = re.compile(r"^#[0-9a-fA-F]{6}$")

pending_pdf_transfers = {}
webview_control = None
page_control = None
share_service = None
file_picker_service = None
BAR_ANIMATION = ft.Animation(300, ft.AnimationCurve.EASE_IN_OUT)
top_bar_band = ft.Container(
    height=0,
    bgcolor="#1e5aa8",
    animate=BAR_ANIMATION,
    animate_size=BAR_ANIMATION,
)
bottom_bar_band = ft.Container(
    height=0,
    bgcolor="#f2f2f2",
    animate=BAR_ANIMATION,
    animate_size=BAR_ANIMATION,
)


def discover_server(timeout=3.0):
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    sock.settimeout(timeout)

    try:
        sock.sendto(DISCOVERY_MESSAGE.encode("utf-8"), ("255.255.255.255", DISCOVERY_PORT))
        data, _ = sock.recvfrom(4096)
        payload = json.loads(data.decode("utf-8", errors="ignore"))
        host = payload.get("host") or "127.0.0.1"
        port = int(payload.get("port", DEFAULT_PORT))
        return f"http://{host}:{port}"
    except (socket.timeout, OSError, ValueError, json.JSONDecodeError):
        return None
    finally:
        sock.close()


class LoworkShopWebView(WebView):
    async def print_pdf(self, path):
        await self._invoke_method(
            method_name="print_pdf",
            arguments={"path": path},
        )


def _parse_pdf_command(message):
    if not message.startswith(PDF_COMMAND_PREFIX):
        return None

    command, payload_json = message[len(PDF_COMMAND_PREFIX):].split(":", 1)
    return command, json.loads(payload_json)


def _store_pdf_transfer(payload):
    transfer_id = payload["id"]
    action = payload["action"]
    name = payload["name"]
    mime_type = payload["mime"]
    count = payload["count"]

    if action not in {"share", "print", "save"}:
        raise ValueError("Acción PDF no válida.")
    if not isinstance(name, str) or not name:
        raise ValueError("Nombre PDF no válido.")
    if not isinstance(mime_type, str) or not (
        mime_type == "application/pdf" or mime_type.startswith("image/")
    ):
        raise ValueError("Tipo de archivo no válido.")
    if action == "print" and mime_type != "application/pdf":
        raise ValueError("Solo se pueden imprimir PDFs.")
    if not isinstance(count, int) or count < 1:
        raise ValueError("Cantidad de chunks no válida.")

    pending_pdf_transfers[transfer_id] = {
        "action": action,
        "name": name,
        "mime": mime_type,
        "chunks": [None] * count,
    }


def _store_pdf_chunk(payload):
    transfer_id = payload["id"]
    index = payload["index"]
    data = payload["data"]
    transfer = pending_pdf_transfers.get(transfer_id)

    if transfer is None:
        raise ValueError("Transferencia PDF desconocida.")
    if not isinstance(index, int) or not isinstance(data, str):
        raise ValueError("Chunk PDF no válido.")
    if index < 0 or index >= len(transfer["chunks"]):
        raise ValueError("Índice PDF fuera de rango.")

    transfer["chunks"][index] = data


def _finish_pdf_transfer(payload):
    transfer_id = payload["id"]
    transfer = pending_pdf_transfers.pop(transfer_id, None)
    if transfer is None:
        raise ValueError("Transferencia PDF desconocida.")
    if any(chunk is None for chunk in transfer["chunks"]):
        raise ValueError("Faltan chunks PDF.")

    file_data = base64.b64decode(
        "".join(transfer["chunks"]),
        validate=True,
    )
    return transfer["action"], transfer["name"], transfer["mime"], file_data


def _write_temp_file(file_data, suffix):
    with tempfile.NamedTemporaryFile(
        prefix="loworkshop-",
        suffix=suffix,
        delete=False,
    ) as temporary:
        temporary.write(file_data)
        return temporary.name


async def _share_file(path, file_name, mime_type):
    title = Path(file_name).stem
    await share_service.share_files(
        [
            ft.ShareFile(
                path=path,
                mime_type=mime_type,
                name=Path(file_name).name,
            )
        ],
        title=title,
        text=(
            f"PDF de la hoja {title}"
            if mime_type == "application/pdf"
            else f"Imagen {title}"
        ),
    )


async def _save_file(file_name, file_data):
    await file_picker_service.save_file(
        dialog_title="Guardar PDF",
        file_name=Path(file_name).name,
        allowed_extensions=[Path(file_name).suffix.lstrip(".")],
        src_bytes=file_data,
    )


async def _handle_pdf_transfer(action, file_name, mime_type, file_data):
    if action == "save":
        await _save_file(file_name, file_data)
        return

    path = _write_temp_file(file_data, Path(file_name).suffix)
    try:
        if action == "share":
            await _share_file(path, file_name, mime_type)
        else:
            await webview_control.print_pdf(path)
    finally:
        try:
            os.unlink(path)
        except OSError as error:
            print("ERROR LIMPIANDO ARCHIVO TEMPORAL:", error)


def _is_dark(hex_color):
    red, green, blue = (int(hex_color[index:index + 2], 16) for index in (1, 3, 5))
    return 0.299 * red + 0.587 * green + 0.114 * blue < 150


def _system_bars_style(top_color, bottom_color):
    top_dark = _is_dark(top_color)
    bottom_dark = _is_dark(bottom_color)
    return ft.SystemOverlayStyle(
        status_bar_color=top_color,
        status_bar_brightness=ft.Brightness.DARK if top_dark else ft.Brightness.LIGHT,
        status_bar_icon_brightness=ft.Brightness.LIGHT if top_dark else ft.Brightness.DARK,
        enforce_system_status_bar_contrast=False,
        system_navigation_bar_color=bottom_color,
        system_navigation_bar_icon_brightness=(
            ft.Brightness.LIGHT if bottom_dark else ft.Brightness.DARK
        ),
        enforce_system_navigation_bar_contrast=False,
    )


def _apply_system_bars(payload):
    top_color = payload["top"]
    bottom_color = payload["bottom"]
    if not (
        isinstance(top_color, str)
        and isinstance(bottom_color, str)
        and HEX_COLOR_PATTERN.match(top_color)
        and HEX_COLOR_PATTERN.match(bottom_color)
    ):
        raise ValueError("Colores de barras del sistema no válidos.")

    insets = page_control.media.padding
    top_bar_band.height = insets.top
    top_bar_band.bgcolor = top_color
    bottom_bar_band.height = insets.bottom
    bottom_bar_band.bgcolor = bottom_color
    page_control.theme = ft.Theme(
        system_overlay_style=_system_bars_style(top_color, bottom_color)
    )
    page_control.update()


async def handle_console_message(event):
    try:
        if event.message.startswith(SYSTEM_BARS_PREFIX):
            payload = json.loads(event.message[len(SYSTEM_BARS_PREFIX):])
            _apply_system_bars(payload)
            return

        parsed = _parse_pdf_command(event.message)
        if parsed is None:
            return

        command, payload = parsed
        if command == "START":
            _store_pdf_transfer(payload)
        elif command == "CHUNK":
            _store_pdf_chunk(payload)
        elif command == "END":
            action, file_name, mime_type, file_data = _finish_pdf_transfer(payload)
            await _handle_pdf_transfer(action, file_name, mime_type, file_data)
        else:
            print("COMANDO PDF DESCONOCIDO:", command)
    except (
        json.JSONDecodeError,
        KeyError,
        TypeError,
        ValueError,
        binascii.Error,
    ) as error:
        print("ERROR RECIBIENDO PDF:", error)


def main(page: ft.Page):
    global page_control
    page_control = page
    page.title = "LoworkShop móvil"
    page.padding = 0
    page.spacing = 0
    page.theme = ft.Theme(
        system_overlay_style=_system_bars_style("#1e5aa8", "#f2f2f2")
    )

    root = ft.Container(
        content=ft.Column(
            controls=[
                ft.Image(
                    src="icon.png",
                    width=160,
                    height=160,
                    fit=ft.BoxFit.CONTAIN,
                ),
                ft.Text(
                    "LoworkShop",
                    size=28,
                    weight=ft.FontWeight.W_700,
                ),
                ft.Text(
                    "Buscando el servidor local...",
                    size=16,
                    color=ft.Colors.ON_SURFACE_VARIANT,
                ),
                ft.ProgressBar(
                    width=220,
                    color="#1e5aa8",
                ),
            ],
            alignment=ft.MainAxisAlignment.CENTER,
            horizontal_alignment=ft.CrossAxisAlignment.CENTER,
            spacing=20,
            expand=True,
        ),
        alignment=ft.Alignment(0, 0),
        expand=True,
        padding=0,
    )
    page.add(root)

    global share_service
    global share_service, file_picker_service
    share_service = ft.Share()
    file_picker_service = ft.FilePicker()
    page.services.extend([share_service, file_picker_service])

    async def connect():
        global webview_control
        while True:
            found = await asyncio.to_thread(discover_server)
            if found:
                webview_control = LoworkShopWebView(
                    url=found,
                    expand=True,
                    on_console_message=handle_console_message,
                )
                root.content = ft.Column(
                    controls=[top_bar_band, webview_control, bottom_bar_band],
                    spacing=0,
                    expand=True,
                )
                page.update()
                return
            await asyncio.sleep(0.5)

    page.run_task(connect)

if __name__ == "__main__":
    ft.run(main)
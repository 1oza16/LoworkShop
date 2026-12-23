import hashlib
import math
import os
import re
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from html import escape
from pathlib import Path
from uuid import UUID, uuid4

from bs4 import BeautifulSoup
from weasyprint import HTML

from core import filesystem
from . import database
from . import events
from . import presence
from .album import INDEX_IMAGES


def _parse_sheet_uuid(value):
    if not isinstance(value, str):
        raise ValueError("El identificador de la hoja no es válido.")
    try:
        return str(UUID(value))
    except ValueError as error:
        raise ValueError("El identificador de la hoja no es válido.") from error


def _sheet_html_path(sheet_uuid):
    return filesystem.NOTES / f"{sheet_uuid}.html"


def _sheet_pdf_path(sheet_uuid):
    return filesystem.PDF / f"{sheet_uuid}.pdf"


# Serializa guardados y cambios de cabecera para que la revisión comprobada sea la escrita.
_sheet_write_lock = threading.Lock()

# Un único hilo: los PDF se escriben en el mismo orden en que se guardó el HTML
_pdf_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="sheet-pdf")


def _schedule_sheet_pdf(sheet_uuid, html_pdf):
    _pdf_executor.submit(_render_sheet_pdf, sheet_uuid, html_pdf)


def _render_sheet_pdf(sheet_uuid, html_pdf):
    html_path = _sheet_html_path(sheet_uuid)
    temporary_pdf = filesystem.PDF / f".{uuid4()}.pdf.tmp"
    try:
        filesystem.PDF.mkdir(parents=True, exist_ok=True)
        HTML(string=html_pdf, base_url=html_path.parent).write_pdf(temporary_pdf)
        # Comprueba la hoja bajo el lock: si se eliminó mientras se generaba, no se recrea el PDF
        with _sheet_write_lock:
            if html_path.is_file():
                os.replace(temporary_pdf, _sheet_pdf_path(sheet_uuid))
    except Exception as error:
        print("ERROR GENERANDO PDF DE HOJA:", error)
    finally:
        temporary_pdf.unlink(missing_ok=True)


def _read_sheet_revision(html_path):
    """Devuelve (html, revision) leídos del mismo fichero, o (None, None) si no existe."""
    if not html_path.is_file():
        return None, None
    content = html_path.read_bytes()
    return content.decode("utf-8"), hashlib.sha256(content).hexdigest()


def _notify_sheet_content(sheet_uuid, revision, origin=None):
    events.EVENT_MANAGER.notify(
        "sheet",
        "sheet-content",
        {"uuid": sheet_uuid, "revision": revision, "origin": origin}
    )


def api_list_sheets(handler):

    try:

        sheets = []

        connection = database.connect()
        records = connection.execute(
            """
            SELECT
                sheets.uuid,
                sheets.plate,
                sheets.date,
                clients.name AS client_name,
                models.name AS model_name,
                brands.name AS brand_name
            FROM sheets
            LEFT JOIN clients ON clients.uuid = sheets.client_uuid
            LEFT JOIN models ON models.uuid = sheets.model_uuid
            LEFT JOIN brands ON brands.uuid = models.brand_uuid
            """
        ).fetchall()
        connection.close()

        for record in records:
            html_path = _sheet_html_path(record["uuid"])
            if not html_path.is_file():
                continue

            date = datetime.fromtimestamp(
                html_path.stat().st_mtime
            )

            sheets.append({
                "uuid": record["uuid"],
                "client_name": record["client_name"],
                "plate": record["plate"],
                "brand_name": record["brand_name"],
                "model_name": record["model_name"],
                "date": record["date"],
                "fecha": date.isoformat(),
                "imageId": get_sheet_image_id(html_path),
                "presence": presence.list_users(record["uuid"])
            })

        sheets.sort(
            key=lambda sheet: sheet["fecha"],
            reverse=True
        )

        now = datetime.now()

        modified_this_month = [
            sheet for sheet in sheets
            if (
                datetime.fromisoformat(sheet["fecha"]).month == now.month
                and
                datetime.fromisoformat(sheet["fecha"]).year == now.year
            )
        ]

        statistics = {
            "total": len(sheets),
            "modificadasEsteMes": len(modified_this_month),
            "ultimaModificacion": (
                sheets[0]["fecha"]
                if sheets
                else None
            )
        }

        return handler.send_json(
            200,
            {
                "hojas": sheets,
                "estadisticas": statistics
            }
        )

    except Exception as e:

        print("ERROR LISTANDO HOJAS:", e)

        return handler.send_json(
            500,
            {
                "error": "No se pudieron cargar las hojas."
            }
        )


def _read_sheet_presence_request(handler):
    try:
        data = handler.read_json()
        if not isinstance(data, dict):
            raise ValueError("La presencia de la hoja no es válida.")
        return (
            _parse_sheet_uuid(data.get("uuid")),
            presence.parse_tab_id(data.get("tabId")),
            presence.parse_field(data.get("field")),
            presence.parse_typing(data.get("typing"))
        )
    except ValueError as error:
        handler.send_json(400, {"ok": False, "error": str(error)})
        return None


def api_join_sheet_presence(handler):
    request = _read_sheet_presence_request(handler)
    if request is None:
        return None

    sheet_uuid, tab_id, field, typing = request
    if not _sheet_html_path(sheet_uuid).is_file():
        return handler.send_json(404, {"ok": False, "error": "No se encontró la hoja."})

    presence.join(sheet_uuid, tab_id, handler.authenticated_user, field, typing)
    return handler.send_json(200, {"ok": True})


def api_leave_sheet_presence(handler):
    request = _read_sheet_presence_request(handler)
    if request is None:
        return None

    sheet_uuid, tab_id, _, _ = request
    presence.leave(sheet_uuid, tab_id)
    return handler.send_json(200, {"ok": True})


def _read_existing_sheet_uuid(handler, prefix):
    try:
        sheet_uuid = _parse_sheet_uuid(handler.path.removeprefix(prefix))
    except ValueError:
        handler.send_json(400, {"ok": False, "error": "Identificador de hoja no válido."})
        return None

    if not _sheet_html_path(sheet_uuid).is_file():
        handler.send_json(404, {"ok": False, "error": "No se encontró la hoja."})
        return None
    return sheet_uuid


def api_get_sheet_state(handler):
    sheet_uuid = _read_existing_sheet_uuid(handler, "/api/get-sheet-state/")
    if sheet_uuid is None:
        return None

    _, revision = _read_sheet_revision(_sheet_html_path(sheet_uuid))
    html_path = _sheet_html_path(sheet_uuid)
    return handler.send_json(200, {
        "ok": True,
        "revision": revision,
        "modifiedAt": int(html_path.stat().st_mtime * 1000) if html_path.is_file() else None,
        "presence": presence.list_users(sheet_uuid)
    })


def api_get_sheet_content(handler):
    sheet_uuid = _read_existing_sheet_uuid(handler, "/api/get-sheet-content/")
    if sheet_uuid is None:
        return None

    html, revision = _read_sheet_revision(_sheet_html_path(sheet_uuid))
    return handler.send_json(200, {
        "ok": True,
        "revision": revision,
        "html": html
    })


def api_get_sheet(handler):

    try:
        sheet_uuid = _parse_sheet_uuid(
            handler.path.removeprefix("/api/get-sheet/")
        )
    except ValueError:
        return handler.send_error(
            400,
            "Identificador de hoja no válido"
        )

    if not _sheet_html_path(sheet_uuid).is_file():
        return handler.send_error(
            404,
            "Hoja no encontrada"
        )

    try:
        host = handler.headers.get("Host")
        url = f"http://{host}/notas/{sheet_uuid}.html"

        return handler.send_json(
            200,
            {
                "ok": True,
                "url": url
            }
        )

    except Exception as e:

        print("ERROR RETORNANDO HOJA:", e)

        handler.send_error(
            500,
            "Error al cargar la hoja"
        )

def api_create_sheet(handler):

    connection = None
    temporary_html = None
    temporary_pdf = None
    backup_html = None
    backup_pdf = None
    replaced_html = False
    replaced_pdf = False
    committed = False

    try:

        data = handler.read_json()
        if not isinstance(data, dict):
            return handler.send_json(
                400,
                {"error": "Los datos para crear la hoja no son válidos."}
            )

        client_uuid = data.get("clientUuid")
        model_uuid = data.get("modelUuid")
        license_plate = data.get("plate")
        date = data.get("date")
        mileage = data.get("mileage")
        mileage_unit = data.get("mileageUnit")

        if not all(
            isinstance(value, str)
            for value in (client_uuid, model_uuid, license_plate, date)
        ):
            return handler.send_json(
                400,
                {"error": "Faltan datos para crear la hoja."}
            )

        license_plate = license_plate.strip()
        date = date.strip()
        if not client_uuid or not model_uuid or not license_plate or not date:
            return handler.send_json(
                400,
                {
                    "error": "Faltan datos para crear la hoja."
                }
            )

        if mileage in (None, ""):
            mileage = None
        elif (
            not isinstance(mileage, int)
            or isinstance(mileage, bool)
            or mileage < 0
        ):
            return handler.send_json(
                400,
                {"error": "El kilometraje no es válido."}
            )

        if mileage_unit not in ("km", "millas"):
            return handler.send_json(
                400,
                {"error": "La unidad de kilometraje no es válida."}
            )

        try:
            date = datetime.strptime(date, "%Y-%m-%d")
        except ValueError:
            return handler.send_json(
                400,
                {"error": "El formato de fecha no es válido."}
            )

        connection = database.connect()
        client = connection.execute(
            "SELECT name FROM clients WHERE uuid = ?",
            (client_uuid,)
        ).fetchone()
        model = connection.execute(
            "SELECT name, brand_uuid FROM models WHERE uuid = ?",
            (model_uuid,)
        ).fetchone()
        if not client or not model:
            return handler.send_json(
                400,
                {"error": "El cliente o modelo seleccionado no existe."}
            )

        client = client["name"]
        brand_uuid = model["brand_uuid"]
        model = model["name"]
        brand = connection.execute(
            "SELECT name FROM brands WHERE uuid = ?",
            (brand_uuid,)
        ).fetchone()["name"]
        sheet_uuid = str(uuid4())
        html_path = _sheet_html_path(sheet_uuid)
        pdf_path = _sheet_pdf_path(sheet_uuid)

        connection.execute(
            """
            INSERT INTO sheets (
                uuid, client_uuid, model_uuid, plate,
                mileage, date, total
            )
            VALUES (?, ?, ?, ?, ?, ?, 0)
            """,
            (
                sheet_uuid,
                client_uuid,
                model_uuid,
                license_plate,
                mileage,
                date.strftime("%Y-%m-%d")
            )
        )

        with (filesystem.STENCIL / "loworkshop_sheet.html").open(
            "r",
            encoding="utf-8"
        ) as file:
            html = file.read()

        client_html = escape(client)
        license_plate_html = escape(license_plate)
        model_html = escape(model)
        date_html = escape(date.strftime("%Y-%m-%d"))
        mileage_html = escape(
            "" if mileage is None else str(mileage)
        )

        html = html.replace("{FICHA_UUID}", sheet_uuid)
        html = html.replace("{CLIENT_UUID}", client_uuid)
        html = html.replace("{BRAND_UUID}", brand_uuid)
        html = html.replace("{MODEL_UUID}", model_uuid)
        html = html.replace("{CLIENTE}", client_html)
        html = html.replace("{MARCA}", escape(brand))
        html = html.replace("{MATRICULA}", license_plate_html)
        html = html.replace("{MODELO}", model_html)
        html = html.replace("{FECHA}", date_html)
        html = html.replace("{KILOMETRAJE}", mileage_html)
        html = html.replace("{TOTAL}", "0.00")
        html = html.replace(
            "{KM_SELECTED}",
            "selected" if mileage_unit == "km" else ""
        )
        html = html.replace(
            "{MILLAS_SELECTED}",
            "selected" if mileage_unit == "millas" else ""
        )

        filesystem.NOTES.mkdir(parents=True, exist_ok=True)
        filesystem.PDF.mkdir(parents=True, exist_ok=True)
        temporary_html = filesystem.NOTES / f".{sheet_uuid}.html.tmp"
        temporary_pdf = filesystem.PDF / f".{sheet_uuid}.pdf.tmp"
        backup_html = filesystem.NOTES / f".{sheet_uuid}.html.backup"
        backup_pdf = filesystem.PDF / f".{sheet_uuid}.pdf.backup"

        temporary_html.write_text(html, encoding="utf-8")
        html_pdf = _prepare_sheet_pdf(html)
        HTML(
            string=html_pdf,
            base_url=filesystem.NOTES
        ).write_pdf(temporary_pdf)

        if html_path.exists():
            shutil.copy2(html_path, backup_html)
        if pdf_path.exists():
            shutil.copy2(pdf_path, backup_pdf)

        os.replace(temporary_html, html_path)
        replaced_html = True
        os.replace(temporary_pdf, pdf_path)
        replaced_pdf = True
        connection.commit()
        committed = True

        for backup in (backup_html, backup_pdf):
            if backup.exists():
                try:
                    backup.unlink()
                except OSError as cleanup_error:
                    print("ERROR ELIMINANDO COPIA TEMPORAL:", cleanup_error)

        return handler.send_json(
            200,
            {
                "ok": True,
                "uuid": sheet_uuid
            }
        )

    except Exception as e:

        print("ERROR CREANDO HOJA:", e)

        try:
            if connection and not committed:
                connection.rollback()
            if not committed:
                if replaced_html:
                    if backup_html and backup_html.exists():
                        os.replace(backup_html, html_path)
                    elif html_path.exists():
                        html_path.unlink()
                elif backup_html and backup_html.exists():
                    backup_html.unlink()
                if replaced_pdf:
                    if backup_pdf and backup_pdf.exists():
                        os.replace(backup_pdf, pdf_path)
                    elif pdf_path.exists():
                        pdf_path.unlink()
                elif backup_pdf and backup_pdf.exists():
                    backup_pdf.unlink()
        except Exception as cleanup_error:
            print("ERROR LIMPIANDO CREACIÓN PARCIAL:", cleanup_error)

        return handler.send_json(
            500,
            {
                "error": "No se pudo crear la hoja."
            }
        )
    finally:
        if connection:
            connection.close()
        for temporary in (temporary_html, temporary_pdf):
            if temporary and temporary.exists():
                try:
                    temporary.unlink()
                except OSError as cleanup_error:
                    print("ERROR ELIMINANDO ARCHIVO TEMPORAL:", cleanup_error)
    
# Actualiza la ficha y reemplaza sus archivos como una sola operación.
def _parse_total(value):
    """Devuelve el total con 2 decimales; None si no se envió y 0 si está vacío."""
    if value is None:
        return None
    if value == "":
        return 0.0
    if isinstance(value, bool):
        raise ValueError("El total no es válido.")
    if isinstance(value, str) and not re.fullmatch(r"\s*\d+(\.\d+)?\s*", value):
        raise ValueError("El total no es válido.")
    try:
        total = round(float(value), 2)
    except (TypeError, ValueError) as error:
        raise ValueError("El total no es válido.") from error
    if not math.isfinite(total) or total < 0:
        raise ValueError("El total no es válido.")
    return total


def sync_sheet_record_and_files(
    sheet_uuid,
    header_data,
    html=None,
    pdf_html=None
):
    current_html = _sheet_html_path(sheet_uuid)
    if not current_html.is_file():
        raise FileNotFoundError(f"No existe la hoja: {current_html}")

    if not isinstance(header_data, dict):
        raise ValueError("Los datos de cabecera no son válidos.")

    client_uuid = header_data.get("clienteUuid")
    model_uuid = header_data.get("modeloUuid")
    license_plate = header_data.get("matricula")
    date = header_data.get("fecha")
    mileage = header_data.get("kilometraje")
    total = _parse_total(header_data.get("total"))
    if not all(
        isinstance(value, str)
        for value in (client_uuid, model_uuid, license_plate, date)
    ):
        raise ValueError("Los datos de cabecera no son válidos.")

    license_plate = license_plate.strip()
    if not license_plate:
        raise ValueError("La matrícula no puede estar vacía.")
    try:
        date = datetime.strptime(date, "%Y-%m-%d")
    except ValueError as error:
        raise ValueError("La fecha de cabecera no es válida.") from error

    if mileage in (None, ""):
        mileage = None
    else:
        if isinstance(mileage, bool):
            raise ValueError("El kilometraje no es válido.")
        try:
            mileage = int(mileage)
        except (TypeError, ValueError) as error:
            raise ValueError("El kilometraje no es válido.") from error
        if mileage < 0:
            raise ValueError("El kilometraje no es válido.")

    connection = database.connect()
    token = str(uuid4())
    temporary_html = filesystem.NOTES / f".{token}.html.tmp"
    backups = {}
    managed_paths = []
    existed_before = {}
    committed = False
    rollback_complete = True

    try:
        sheet_record = connection.execute(
            "SELECT uuid FROM sheets WHERE uuid = ?",
            (sheet_uuid,)
        ).fetchone()
        client = connection.execute(
            "SELECT uuid, name FROM clients WHERE uuid = ?",
            (client_uuid,)
        ).fetchone()
        model = connection.execute(
            "SELECT uuid, name, brand_uuid FROM models WHERE uuid = ?",
            (model_uuid,)
        ).fetchone()
        if not sheet_record or not client or not model:
            raise ValueError(
                "La ficha no existe o el cliente/modelo no existe."
            )

        brand = connection.execute(
            "SELECT uuid, name FROM brands WHERE uuid = ?",
            (model["brand_uuid"],)
        ).fetchone()
        if not brand:
            raise ValueError("La marca seleccionada no existe.")

        if html is None:
            html = current_html.read_text(encoding="utf-8")
        if not isinstance(html, str):
            raise ValueError("El contenido de la hoja no es válido.")
        if pdf_html is not None and not isinstance(pdf_html, str):
            raise ValueError("El contenido PDF de la hoja no es válido.")

        if total is None:
            saved_sheet = connection.execute(
                "SELECT total FROM sheets WHERE uuid = ?",
                (sheet_uuid,)
            ).fetchone()
            total = saved_sheet["total"]

        soup = _update_sheet_header(
            html,
            client,
            brand,
            model,
            license_plate,
            date,
            mileage,
            total,
            connection
        )
        html = str(soup)
        html_pdf = _prepare_sheet_pdf(html, pdf_html)

        filesystem.NOTES.mkdir(parents=True, exist_ok=True)
        managed_paths = [current_html]
        existed_before = {path: path.exists() for path in managed_paths}
        for path in managed_paths:
            if path.exists():
                backup = path.with_name(f".{token}-{path.name}.backup")
                shutil.copy2(path, backup)
                backups[path] = backup

        temporary_html.write_text(html, encoding="utf-8")

        cursor = connection.execute(
            """
            UPDATE sheets
            SET client_uuid = ?,
                model_uuid = ?,
                plate = ?,
                mileage = ?,
                date = ?,
                total = COALESCE(?, total)
            WHERE uuid = ?
            """,
            (
                client_uuid,
                model_uuid,
                license_plate,
                mileage,
                date.strftime("%Y-%m-%d"),
                total,
                sheet_uuid
            )
        )
        if cursor.rowcount == 0:
            raise ValueError("La ficha no existe en la base de datos.")

        os.replace(temporary_html, current_html)
        connection.commit()
        committed = True
        _schedule_sheet_pdf(sheet_uuid, html_pdf)

        for backup in backups.values():
            try:
                backup.unlink()
            except OSError as cleanup_error:
                print("ERROR ELIMINANDO COPIA DE SEGURIDAD:", cleanup_error)

        return {"ok": True}
    except Exception:
        if not committed:
            connection.rollback()
            for path in managed_paths:
                try:
                    if path in backups and backups[path].exists():
                        os.replace(backups[path], path)
                    elif not existed_before.get(path, True) and path.exists():
                        path.unlink()
                except OSError as cleanup_error:
                    rollback_complete = False
                    print("ERROR RESTAURANDO ARCHIVO DE FICHA:", cleanup_error)
        raise
    finally:
        connection.close()
        if temporary_html.exists():
            try:
                temporary_html.unlink()
            except OSError as cleanup_error:
                print("ERROR ELIMINANDO ARCHIVO TEMPORAL:", cleanup_error)
        if committed or rollback_complete:
            for backup in backups.values():
                if backup.exists():
                    try:
                        backup.unlink()
                    except OSError as cleanup_error:
                        print("ERROR ELIMINANDO COPIA DE SEGURIDAD:", cleanup_error)


def _update_sheet_header(
    html,
    client,
    brand,
    model,
    license_plate,
    date,
    mileage,
    total,
    connection
):
    soup = BeautifulSoup(html, "html.parser")
    clients = connection.execute(
        "SELECT uuid, name FROM clients ORDER BY name COLLATE NOCASE"
    ).fetchall()
    brands = connection.execute(
        "SELECT uuid, name FROM brands ORDER BY name COLLATE NOCASE"
    ).fetchall()
    models = connection.execute(
        """
        SELECT uuid, name
        FROM models
        WHERE brand_uuid = ?
        ORDER BY name COLLATE NOCASE
        """,
        (brand["uuid"],)
    ).fetchall()

    for element_id, records, selected in (
        ("sheet-client", clients, client["uuid"]),
        ("sheet-brand", brands, brand["uuid"]),
        ("sheet-model", models, model["uuid"])
    ):
        select = soup.find(id=element_id)
        if not select:
            continue
        select.clear()
        for record in records:
            option = soup.new_tag("option", value=record["uuid"])
            option.string = record["name"]
            if record["uuid"] == selected:
                option["selected"] = ""
            select.append(option)
        if element_id == "sheet-model":
            select.attrs.pop("disabled", None)

    for element_id, value in (
        ("sheet-license-plate", license_plate),
        ("sheet-date", date.strftime("%Y-%m-%d")),
        ("sheet-mileage", "" if mileage is None else str(mileage))
    ):
        element = soup.find(id=element_id)
        if element:
            element["value"] = value

    total_input = soup.select_one(".total-price-input")
    if total_input:
        total_input["value"] = f"{total:.2f}"

    return soup


def _prepare_sheet_pdf(html, pdf_html=None):
    source = BeautifulSoup(html, "html.parser")
    soup = BeautifulSoup(pdf_html or html, "html.parser")
    if soup.body:
        soup.body["data-can-print"] = "true"

    for element in soup.select("[href], [src]"):
        for attribute in ("href", "src"):
            resource_url = element.get(attribute)
            if resource_url and (
                resource_url.startswith(("../assets/", "../img/"))
                or resource_url == "../index.html"
            ):
                element[attribute] = f"../{resource_url}"

    for image in soup.select("img[data-image-id]"):
        image_path = INDEX_IMAGES.get(image.get("data-image-id"))

        if image_path is not None:
            image["src"] = image_path.resolve().as_uri()

    source_controls = source.select(".info-grid .info-value")
    pdf_controls = soup.select(".info-grid .info-value")

    for source_control, pdf_control in zip(source_controls, pdf_controls):
        if source_control.name == "select":
            selected = source_control.find("option", selected=True)
            if selected is None:
                selected = source_control.find("option")
            value = selected.get_text() if selected else ""
            if pdf_control.name == "select":
                source_options = source_control.find_all("option")
                pdf_options = pdf_control.find_all("option")
                selected_index = next(
                    (
                        index for index, option in enumerate(source_options)
                        if option is selected
                    ),
                    None
                )
                for option in pdf_options:
                    option.attrs.pop("selected", None)
                if selected_index is not None and selected_index < len(pdf_options):
                    pdf_options[selected_index]["selected"] = ""
            elif pdf_control.name == "span":
                pdf_control.clear()
                pdf_control.string = value
        else:
            value = source_control.get("value", "")
            if pdf_control.name == "input":
                pdf_control["value"] = value
            elif pdf_control.name == "span":
                pdf_control.clear()
                pdf_control.string = value

    for control in soup.select(
        ".labor-cost-input, .total-price-input, .info-value"
    ):
        if control.name == "span":
            continue
        span = soup.new_tag("span")
        span["class"] = control.get("class", [])
        if control.get("style"):
            span["style"] = control["style"]
        if control.name == "select":
            selected = control.find("option", selected=True)
            if selected is None:
                selected = control.find("option")
            span.string = selected.get_text() if selected else ""
        else:
            span.string = control.get("value", "")
        control.replace_with(span)
    return str(soup)


def _read_sheet_sync_payload(data, header_key, require_header=False):
    if not isinstance(data, dict):
        raise ValueError("Los datos de guardado no son válidos.")

    sheet_uuid = _parse_sheet_uuid(data.get("uuid"))
    header_data = data.get(header_key)
    if header_data is None and not require_header:
        return sheet_uuid, None
    if not isinstance(header_data, dict):
        raise ValueError("Los datos de cabecera no son válidos.")
    return sheet_uuid, header_data


def _read_collaboration_fields(data):
    base_revision = data.get("baseRevision")
    origin = data.get("tabId")
    if base_revision is not None and not isinstance(base_revision, str):
        raise ValueError("La revisión de la hoja no es válida.")
    if origin is not None:
        origin = presence.parse_tab_id(origin)
    return base_revision, origin


def _send_sheet_conflict(handler, current_revision):
    return handler.send_json(409, {
        "ok": False,
        "conflict": True,
        "revision": current_revision,
        "error": "La hoja fue modificada por otra sesión."
    })


def _write_sheet_files(sheet_uuid, header_data, html, html_pdf):
    if header_data is not None:
        sync_sheet_record_and_files(
            sheet_uuid,
            header_data,
            html,
            html_pdf
        )
        return

    html_path = _sheet_html_path(sheet_uuid)
    if not html_path.is_file():
        raise FileNotFoundError(f"No existe la hoja: {html_path}")
    html_pdf = _prepare_sheet_pdf(html, html_pdf)

    temporary_html = filesystem.NOTES / f".{uuid4()}.html.tmp"
    try:
        temporary_html.write_text(html, encoding="utf-8")
        os.replace(temporary_html, html_path)
    finally:
        temporary_html.unlink(missing_ok=True)
    _schedule_sheet_pdf(sheet_uuid, html_pdf)


def api_save_sheet(handler):
    try:
        data = handler.read_json()
        sheet_uuid, header_data = _read_sheet_sync_payload(
            data,
            "datosCabecera"
        )
        html = data.get("html")
        html_pdf = data.get("pdfHtml")
        if (
            not isinstance(html, str)
            or not isinstance(html_pdf, str)
        ):
            raise ValueError("Los datos de guardado no son válidos.")
        base_revision, origin = _read_collaboration_fields(data)

        with _sheet_write_lock:
            _, current_revision = _read_sheet_revision(_sheet_html_path(sheet_uuid))
            if base_revision is not None and base_revision != current_revision:
                return _send_sheet_conflict(handler, current_revision)

            _write_sheet_files(sheet_uuid, header_data, html, html_pdf)
            _, revision = _read_sheet_revision(_sheet_html_path(sheet_uuid))

        _notify_sheet_content(sheet_uuid, revision, origin)
        return handler.send_json(200, {"ok": True, "revision": revision})
    except ValueError as error:
        return handler.send_json(400, {"ok": False, "error": str(error)})
    except Exception as error:
        print("ERROR GUARDANDO HOJA:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": str(error)}
        )


def api_update_sheet_metadata(handler):
    try:
        data = handler.read_json()
        sheet_uuid, header_data = _read_sheet_sync_payload(
            data,
            "headerData",
            require_header=True
        )

        with _sheet_write_lock:
            sync_sheet_record_and_files(sheet_uuid, header_data)
            _, revision = _read_sheet_revision(_sheet_html_path(sheet_uuid))

        _notify_sheet_content(sheet_uuid, revision)
        return handler.send_json(200, {"ok": True, "revision": revision})
    except ValueError as error:
        return handler.send_json(400, {"ok": False, "error": str(error)})
    except Exception as error:
        print("ERROR ACTUALIZANDO DATOS DE HOJA:", error)
        return handler.send_json(
            500,
            {"ok": False, "error": str(error)}
        )

def api_delete_sheet(handler):

    connection = None

    try:

        data = handler.read_json()
        if not isinstance(data, dict):
            return handler.send_json(
                400,
                {"error": "Los datos para eliminar la hoja no son válidos."}
            )

        try:
            sheet_uuid = _parse_sheet_uuid(data.get("uuid"))
        except ValueError:
            return handler.send_json(
                400,
                {
                    "error": "Identificador de hoja no válido."
                }
            )

        html_path = _sheet_html_path(sheet_uuid)
        pdf_path = _sheet_pdf_path(sheet_uuid)

        connection = database.connect()
        sheet_record = connection.execute(
            "SELECT uuid FROM sheets WHERE uuid = ?",
            (sheet_uuid,)
        ).fetchone()
        if not sheet_record and not html_path.is_file():
            return handler.send_json(
                404,
                {
                    "error": "La hoja no existe."
                }
            )

        # Bajo el lock para que una renderización en curso no recree el PDF
        with _sheet_write_lock:
            html_path.unlink(missing_ok=True)
            pdf_path.unlink(missing_ok=True)

        connection.execute(
            "DELETE FROM sheets WHERE uuid = ?",
            (sheet_uuid,)
        )
        connection.commit()
        events.EVENT_MANAGER.notify(
            "sheet",
            "sheet-deleted",
            {"uuid": sheet_uuid}
        )

        return handler.send_json(
            200,
            {
                "ok": True
            }
        )

    except Exception as e:

        if connection:
            connection.rollback()
        print("ERROR ELIMINANDO HOJA:", e)

        return handler.send_json(
            500,
            {
                "error": "No se pudo eliminar la hoja."
            }
        )
    finally:
        if connection:
            connection.close()

def get_sheet_image_id(sheet_path):
    """Obtiene el identificador de la imagen de catálogo de una hoja."""

    try:
        with sheet_path.open("r", encoding="utf-8") as file:
            soup = BeautifulSoup(file, "html.parser")

        model_img = soup.select_one(
            "#vehicle-image[data-image-id], #modelImg[data-image-id]"
        )

        if model_img is None:
            return None

        return model_img.get("data-image-id") or None

    except (OSError, UnicodeDecodeError) as e:
        print(f"ERROR LEYENDO IMAGEN DE HOJA {sheet_path.name}: {e}")
        return None
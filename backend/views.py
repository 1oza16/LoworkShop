from core import filesystem


def api_get_view(handler):

    view_name = handler.path.removeprefix("/api/get-view/")

    view_path = filesystem.VIEWS / f"{view_name}.html"

    if not view_path.is_file():
        return handler.send_error(
            404,
            "Vista no encontrada"
        )

    try:
        with open(view_path, "r", encoding="utf-8") as f:
            html = f.read()

        content = html.encode("utf-8")

        handler.send_response(200)
        handler.send_header(
            "Content-Type",
            "text/html; charset=utf-8"
        )
        handler.send_header(
            "Content-Length",
            str(len(content))
        )
        handler.end_headers()

        handler.wfile.write(content)

    except Exception as e:

        print("ERROR CARGANDO VISTA:", e)

        handler.send_error(
            500,
            "Error al cargar la vista"
        )
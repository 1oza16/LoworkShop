import sqlite3
from . import database


def get_statistics_data():
    connection = database.connect()

    try:
        records = connection.execute(
            """
            SELECT
                sheets.uuid,
                sheets.client_uuid,
                clients.name AS client,
                sheets.model_uuid,
                models.name AS model,
                models.brand_uuid,
                brands.name AS brand,
                sheets.date,
                sheets.mileage,
                sheets.plate
            FROM sheets
            LEFT JOIN clients ON clients.uuid = sheets.client_uuid
            LEFT JOIN models ON models.uuid = sheets.model_uuid
            LEFT JOIN brands ON brands.uuid = models.brand_uuid
            """
        ).fetchall()

        return [dict(record) for record in records]
    finally:
        connection.close()


def api_get_statistics_data(handler):
    try:
        return handler.send_json(
            200,
            {"records": get_statistics_data()}
        )
    except (sqlite3.Error, OSError) as error:
        print("ERROR CARGANDO ESTADÍSTICAS:", error)
        return handler.send_json(
            500,
            {"error": "No se pudieron cargar las estadísticas."}
        )
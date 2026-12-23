import os
import http.server
import socketserver
import threading
import webbrowser

from backend import album, api
from core import discovery, filesystem

# Entrada a la carpeta del proyecto
os.chdir(filesystem.ROOT)

PORT = 8000


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def start_server():
    with ThreadingHTTPServer(("", PORT), api.LoworkShopHandler) as httpd:
        print(f"Servidor HTTP iniciado en http://localhost:{PORT}")
        print(f"Accesible desde la red local en http://0.0.0.0:{PORT}")
        httpd.serve_forever()


def start_discovery():
    udp_server = discovery.start_discovery_server(http_port=PORT)
    print(f"Descubrimiento UDP activo en udp://0.0.0.0:{discovery.DISCOVERY_PORT}")
    udp_server.serve_forever()


if __name__ == "__main__":
    album.generate_cars_index()

    threading.Thread(target=start_server, daemon=True).start()
    threading.Thread(target=start_discovery, daemon=True).start()

    webbrowser.open(f"http://localhost:{PORT}")
    input("LoworkShop en ejecución. Pulsa ENTER para cerrar...\n")
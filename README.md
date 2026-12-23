![Logo](img/isologo.png)

# LoworkShop

LoworkShop es una aplicación de escritorio para talleres de reparación de vehículos. Permite crear y editar fichas de trabajo, organizar las fotos de cada marca y modelo, planificar eventos en un calendario y consultar estadísticas del taller.

Todo se guarda en local, en el equipo del taller: fichas, PDF, imágenes y base de datos. No depende de servicios externos ni de la nube.

---

# Funcionalidades

## Inicio

Panel con el listado de fichas. Desde aquí se crean nuevas fichas, se abren, se editan los datos de cliente, marca, modelo y kilometraje, o se eliminan (solo jefe).

## Hojas (fichas de reparación)

- Creación de fichas a partir de una plantilla HTML.
- Editor tipo procesador de textos: negrita, cursiva, subrayado, listas, alineaciones, tamaño de fuente y copiar formato.
- Inserción de la foto del vehículo desde el álbum.
- Autoguardado tras una pausa en la edición y guardado manual.
- Cada ficha se guarda como HTML editable y genera su PDF.
- Colaboración en tiempo real: se ve qué usuarios tienen abierta la misma ficha y qué campo está editando cada uno, y los cambios de los demás aparecen sin recargar. Si dos personas modifican la misma versión, el sistema avisa del conflicto antes de sobrescribir nada.
- Visor PDF integrado con miniaturas, zoom, impresión, descarga y compartir.

## Álbum

Biblioteca de fotos organizada por marca y modelo:

```
Marca/
  Modelo/
    foto1.jpg
    foto2.png
```

- Subida de imágenes desde el equipo o desde una URL.
- Creación de marcas y modelos sin salir de la pantalla.
- Vista previa ampliada.
- Las marcas, modelos y fotos conservan su identificador al renombrarlos.
- Aviso antes de sobrescribir una imagen repetida.

## Calendario

Calendario con vistas de día, semana y mes basado en FullCalendar.

- Eventos globales del taller y eventos personalizados con trabajadores asignados.
- Cada usuario gestiona sus eventos privados.
- Los eventos pueden vincularse a una ficha.
- Arrastrar para mover eventos y cambiar su duración.
- Adaptado a pantallas móviles.

## Estadísticas

Gráficos sobre la actividad del taller: fichas por mes, fichas por marca, modelos más frecuentes y distribución de kilometraje. Permite filtrar los datos.

## Base de Datos

Vista de administración de las tablas de clientes, marcas, modelos, fichas y usuarios. Permite listar, crear, editar y eliminar registros, con filtros.

## Configuración

- Datos del usuario y foto de perfil (archivo o URL).
- Cambio de correo electrónico y de contraseña.

---

# Usuarios y permisos

Cada usuario tiene uno de estos tipos:

| Permiso | Jefe | Trabajador |
|---|:---:|:---:|
| Inicio, Hojas, Álbum, Calendario y Configuración | ✔ | ✔ |
| Crear y editar fichas | ✔ | ✔ |
| Eliminar fichas | ✔ | |
| Abrir, compartir o imprimir PDF | ✔ | |
| Estadísticas y Base de Datos | ✔ | |
| Eliminar elementos del álbum | ✔ | |

La interfaz oculta las opciones no disponibles, y el servidor vuelve a comprobar cada operación.

Las sesiones duran 24 horas.

---

# Próximas mejoras

- **Chat entre usuarios**: mensajería interna del taller.
- **Tablón de anuncios**: avisos para todo el equipo.
- **Notificaciones**: avisos de cambios en fichas, eventos asignados y anuncios nuevos.
- **Tema claro y oscuro** configurable por usuario, con iconos SVG que cambian de color según el estado.
- **Creación de datos desde los selectores**: crear un cliente, marca o modelo sin salir de la ficha.
- **Fecha de última modificación** visible en Inicio y Hojas.

---

# Instalación y uso

Para probar la aplicación sin instalar nada, descarga la release **ZIP** (Windows) o **APK** (Android) desde la sección de releases del repositorio.

Para ejecutarla desde el código fuente, sigue los requisitos y pasos de [DEVELOPMENT.md](DEVELOPMENT.md) y después:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
python loworkshop.py
```

La aplicación se abre en el navegador en `http://localhost:8000`. Para usarla desde otro equipo de la red local, permite los puertos `8000` y `9999` en el firewall y accede con la IP del equipo servidor.

Usuarios de prueba (contraseña `12345678` para ambos):

| Usuario | Contraseña | Tipo |
|---|---|---|
| `loworkshop` | `12345678` | Jefe |
| `trabajador` | `12345678` | Trabajador |

La app móvil para Android (en `mobile/`) busca el servidor en la red local y muestra la misma interfaz dentro de la aplicación.

---

# Tecnologías

- **Backend:** Python, servidor HTTP propio, SQLite, WeasyPrint (PDF), bcrypt (contraseñas), BeautifulSoup (fichas).
- **Frontend:** HTML, CSS y JavaScript sin compilación.
- **Bibliotecas:** PDF.js, FullCalendar y Chart.js, incluidas en `assets/vendor/`.
- **Escritorio:** PyInstaller para generar el ejecutable de Windows.
- **Móvil:** Flet.

---

# Estructura del proyecto

```
LoworkShop/
├── assets/          # CSS y JavaScript del frontend
│   ├── common/      # Código compartido por todas las pantallas
│   ├── index/       # Panel principal, una carpeta por vista
│   ├── login/
│   ├── sheet/       # Editor de fichas
│   └── vendor/      # Bibliotecas de terceros
├── backend/         # API, autenticación, fichas, álbum, calendario y estadísticas
├── core/            # Rutas del sistema de archivos y descubrimiento de servidores
├── database/        # Esquema y base de datos SQLite
├── docs/            # Documentación técnica
├── img/             # Imágenes e iconos
├── mobile/          # Cliente Android (Flet)
├── sheets/          # Fichas HTML, PDF y plantilla
├── storage/         # Álbum y perfiles de usuario
├── views/           # Fragmentos HTML de las vistas
├── index.html       # Panel principal
├── login.html       # Inicio de sesión
├── loworkshop.py    # Punto de entrada
└── loworkshop.spec  # Configuración de PyInstaller
```

Más detalles para desarrolladores en [DEVELOPMENT.md](DEVELOPMENT.md) y en la carpeta [docs/](docs/).

---

# Filosofía

LoworkShop es una herramienta pensada para talleres: rápida, sencilla y local. Los documentos y las fotos permanecen bajo control del taller.

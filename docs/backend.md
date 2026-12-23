# Módulos Python del backend

Este documento describe la responsabilidad de cada módulo Python que forma parte actualmente de `backend/` y cómo se relacionan entre sí.

## Paquetes y librerías Python

Las dependencias externas del backend se declaran en `backend/requirements.txt`:

- `beautifulsoup4` (`BeautifulSoup`): analiza y actualiza el HTML de las fichas de reparación.
- `bcrypt`: genera y verifica los hashes de contraseñas.
- `WeasyPrint`: genera los PDF de las fichas a partir de HTML y CSS.
- `tzdata`: proporciona la base IANA de zonas horarias usada por `zoneinfo` en Windows.

El resto de los módulos utilizan la biblioteca estándar de Python y no requieren paquetes adicionales.

## Módulos

### `api.py` — servidor HTTP y enrutamiento

Define `LoworkShopHandler`, el manejador HTTP que recibe las peticiones del frontend y sirve los archivos estáticos. Centraliza las rutas GET, POST, PUT y DELETE y delega cada operación al módulo de dominio correspondiente.

Sirve los módulos `.mjs` con el tipo MIME JavaScript requerido por los módulos de navegador y los workers. Las respuestas de `/pdf/` se marcan `no-store` para evitar que el navegador almacene documentos de clientes.

También comprueba el acceso a páginas y API mediante las sesiones de `auth.py`, restringe rutas internas, valida el origen de las operaciones que modifican datos y expone canales Server-Sent Events (SSE). Cuando una operación termina correctamente, notifica a los canales afectados para que las vistas abiertas puedan actualizarse.

Es el punto de entrada HTTP: los demás módulos implementan operaciones concretas y `api.py` las conecta con sus rutas.

### `auth.py` — autenticación y sesiones

Valida las credenciales de los usuarios activos usando las funciones de contraseñas de `database.py`. Crea, consulta y elimina sesiones en SQLite, con una duración de 24 horas y una sesión activa por usuario.

También implementa los endpoints de inicio de sesión, cierre de sesión, consulta de sesión y gestión de foto de perfil, y gestiona la cookie `session_id` (`HttpOnly`, `SameSite=Lax`). La sesión expone los datos públicos necesarios para la interfaz: UUID, nombre, tipo, correo, permisos y ruta de foto de perfil.

La foto se guarda en `storage/profiles/` con el UUID de la sesión como nombre; el cliente no puede elegir el usuario destino. `POST /api/profile/photo` acepta archivos JPG, PNG y WebP de hasta 5 MB o una URL HTTP(S) pública, que descarga con límite de tamaño y tiempo, valida también tras redirecciones y verifica la firma de la imagen. `DELETE /api/profile/photo` elimina únicamente las extensiones admitidas para el UUID de la sesión. Ambas operaciones requieren el permiso `profile.photo`.

`POST /api/profile/email` actualiza únicamente el correo del usuario autenticado. Valida el formato, normaliza el valor y rechaza direcciones ya asociadas a otra cuenta; por ahora no verifica la titularidad mediante envío de correo. Requiere el permiso `profile.email`.

`POST /api/profile/password` exige la contraseña actual antes de actualizar la contraseña del usuario autenticado. La nueva contraseña se almacena con bcrypt y reutiliza las reglas compartidas de mínimo 8 caracteres y máximo 72 bytes. Requiere el permiso `profile.password`.

### Permisos por rol

`auth.py` deriva los permisos del rol guardado en la base de datos. `api.py` comprueba esos permisos en las rutas de API, las vistas HTML y los archivos directos de fichas, PDF y álbum; ocultar un control en el frontend no sustituye esta comprobación. Los roles desconocidos no reciben permisos.

- `jefe`: acceso completo a vistas, fichas, álbum y base de datos.
- `trabajador`: puede abrir Inicio, Hojas, Álbum, Calendario y Configuración; leer, crear y editar fichas, pero no eliminarlas. Puede añadir contenido, crear carpetas y renombrar elementos del álbum, pero no eliminarlos. No puede abrir los PDF ni usar las opciones de compartir o imprimir; tampoco puede limpiar el formulario de una ficha.
- Los permisos `sheet.pdf` y `sheet.clear`, reservados al jefe, protegen el acceso directo a `/pdf/` y la acción de limpiar el formulario, respectivamente. El trabajador conserva `sheet.read` para abrir y editar las fichas HTML.
- Estadísticas y la vista de Base de Datos quedan reservadas al jefe. Para que el flujo de fichas funcione, el trabajador puede consultar únicamente las tablas auxiliares `clients`, `sheets`, `brands` y `models`; no puede listar tablas ni crear, editar o eliminar registros directamente.
- Las sobrescrituras que reemplazan fotos, carpetas o elementos del álbum requieren permiso de eliminación; así, crear o renombrar no permite borrar contenido existente indirectamente.
- Ambos roles pueden cambiar su propia foto de perfil mediante el permiso `profile.photo`.
- Ambos roles pueden actualizar su propio correo mediante `profile.email`; el formato y la unicidad se validan en el backend. La verificación de titularidad por correo queda pendiente.
- Ambos roles pueden cambiar su contraseña con `profile.password`, verificando primero la contraseña actual y conservando el hash bcrypt.

### `database.py` — acceso a SQLite y CRUD

Centraliza las conexiones a `database/loworkshop.db`, las consultas y las operaciones de creación, lectura, actualización y eliminación de registros. Expone endpoints para listar tablas, consultar sus columnas y administrar registros.

Además, prepara elementos del esquema utilizados por la aplicación al abrir una conexión, como las columnas de metadatos de fichas y la tabla de sesiones. Las migraciones de esquema se serializan dentro del proceso para evitar carreras entre peticiones concurrentes. Gestiona el hash y la verificación de contraseñas con bcrypt, evita exponer columnas sensibles y genera UUID cuando corresponde.

Los nombres de usuario se recortan y se mantienen únicos distinguiendo mayúsculas/minúsculas mediante un índice SQLite. `create_record()` rechaza duplicados con un error explícito, y el login conserva esa diferencia.

Al conectar también crea las tablas internas `calendar_events` y `calendar_event_users` si aún no existen. Estas tablas se excluyen del CRUD genérico de Base de Datos para que los permisos de eventos solo puedan aplicarse desde su API de dominio.

### `calendar_events.py` — eventos locales del calendario

Implementa el CRUD de eventos persistidos en SQLite y devuelve solo los que el usuario puede consultar. Los roles se determinan mediante los permisos existentes de `auth.py`: los jefes gestionan eventos globales y personalizados, pueden cambiar el tipo de evento y cada usuario solo gestiona sus propios eventos privados. Los eventos personalizados guardan los trabajadores asignados en la tabla puente; los globales se muestran a todos.

Las fechas y horas se interpretan en `Europe/Madrid`. Los eventos de día completo se almacenan como rangos de fechas con fin exclusivo, según el formato de FullCalendar. Un evento puede vincularse manualmente a una ficha existente; crear una ficha no genera eventos automáticamente. Google Calendar y OAuth no forman parte de esta fase.

### `album.py` — biblioteca de vehículos e imágenes

Gestiona las marcas, modelos, fotos y portadas almacenadas en `storage/album/`. Construye el catálogo `storage/album/index.json`, mantiene los identificadores persistentes de las imágenes y sirve imágenes y portadas al frontend.

Incluye las operaciones API para guardar y borrar fotos, guardar y borrar portadas, crear y eliminar carpetas de álbum, y renombrar elementos. Las fotos pueden recibirse como contenido base64 o desde una URL.

### `sheet.py` — fichas de reparación y documentos PDF

Gestiona las fichas HTML guardadas en `sheets/html/<uuid>.html`, sus PDF en `sheets/pdf/<uuid>.pdf` y la plantilla en `sheets/templates/`. Permite listar, abrir, crear, guardar, actualizar metadatos y eliminar fichas. Todas las operaciones reciben el `uuid` de la ficha, validado por `_parse_sheet_uuid()`; el nombre no forma parte del archivo ni de la base de datos.

Al crear o actualizar una ficha, coordina sus datos con los registros SQLite de clientes, vehículos y fichas. Utiliza BeautifulSoup para actualizar el HTML y WeasyPrint para generar el PDF. La sincronización actualiza los campos de cabecera del registro sin renombrar archivos. Guardar escribe el HTML de forma síncrona y regenera el PDF en segundo plano (`_pdf_executor`, un solo hilo, `_schedule_sheet_pdf`): el PDF puede tardar un poco más que el HTML, y las renderizaciones se aplican en orden, así que gana el último guardado. Al renderizar, `_render_sheet_pdf` escribe en un archivo temporal y lo sustituye bajo `_sheet_write_lock` solo si el HTML sigue existiendo; eliminar una ficha usa el mismo lock para que un PDF pendiente no la recree. Usa archivos temporales y copias auxiliares para restaurar el HTML si falla la operación.

La lista de fichas incluye el campo `presence` con los usuarios que tienen la ficha abierta, gestionados por `presence.py`. Los endpoints `/api/sheet-presence/join` y `/api/sheet-presence/leave` se gestionan en `presence.py` y publican sus propios eventos.

Cada ficha tiene una revisión calculada como SHA-256 de los bytes del HTML. `GET /api/get-sheet-state/` devuelve `revision` y `presence`; `GET /api/get-sheet-content/` devuelve `revision` y `html`. `POST /api/save-sheet` acepta `baseRevision` y, dentro de `_sheet_write_lock`, responde 409 con `conflict: true` y la revisión actual si otra sesión guardó antes. Tras guardar o actualizar metadatos, emite `sheet-content` en el canal `sheet` con `{uuid, revision, origin}`. Al eliminar una ficha, `POST /api/delete-sheet` emite `sheet-deleted` con `{uuid}`; además, `GET /api/get-sheet-state/` responde 404 si el HTML ya no existe, lo que el cliente usa como respaldo si se pierde el evento.

Antes de renderizar cualquier PDF, `_prepare_sheet_pdf()` activa `data-can-print="true"`, convierte los controles editables en texto estático y resuelve las rutas relativas de recursos desde `sheets/html/` hasta la raíz del proyecto. Los selects sin opción marcada usan su primera opción, conforme al comportamiento por defecto de HTML. El HTML guardado permanece editable; pasar la plantilla sin preparar a WeasyPrint ocultaría el documento por sus reglas de impresión.

Las imágenes de vehículo se resuelven desde `data-image-id` usando el índice del álbum. Para las tarjetas de fichas se reconoce el identificador actual `vehicle-image` y también el legado `modelImg`.

`api.py` conserva las URLs estáticas existentes (`/notas/`, `/pdf/`, `/fotos_coches/` y `/img/profiles/`) y las traduce a las nuevas ubicaciones físicas para mantener compatibilidad con el frontend.

### `statistics.py` — datos de estadísticas

Consulta las fichas junto con sus clientes, modelos y marcas, y ofrece esos registros mediante un endpoint JSON. El frontend utiliza los datos para calcular y mostrar las estadísticas.

### `presence.py` — usuarios con una ficha abierta

Guarda en memoria qué pestañas tienen abierta cada ficha, identificadas por un `tab_id` generado en el navegador, el campo de la hoja que cada pestaña tiene enfocado (`field`) y los campos con cambios sin sincronizar (`typing`, máximo 20). Un mismo usuario aparece una sola vez aunque tenga varias pestañas abiertas, y deja de aparecer al cerrar la última. No hay caducidad: una pestaña se elimina solo al recibir `leave` (cierre normal con `pagehide`). Cada pestaña envía un latido cada 15 s, que vuelve a registrar la presencia tras reiniciar el servidor y revisa cambios perdidos. El estado se pierde al reiniciar el servidor. Publica `sheet-presence` en el canal `sheet` solo cuando cambian los usuarios, sus campos o sus campos en edición.

### `events.py` — notificaciones en tiempo real

Mantiene el registro en memoria de los suscriptores SSE organizados por canal (`album`, `calendar`, `database`, `sheet`, `sheets` y `statistics`). Cada mensaje lleva un nombre de evento y un payload JSON. `api.py` registra las conexiones y este módulo distribuye notificaciones cuando una operación cambia datos relacionados.

No almacena eventos de forma persistente: sirve para avisar a las vistas conectadas durante la ejecución actual del servidor.

### `views.py` — fragmentos HTML de vistas

Busca una vista HTML por nombre dentro de `views/` y la devuelve al cliente como HTML. Responde con error si el archivo solicitado no existe o no se puede leer.

## Cómo colaboran

1. `loworkshop.py` inicia el servidor usando `LoworkShopHandler` de `api.py`.
2. `api.py` comprueba la petición, aplica las restricciones correspondientes y selecciona la ruta.
3. El módulo encargado ejecuta la lógica de la función: `auth.py`, `database.py`, `album.py`, `sheet.py`, `statistics.py`, `calendar_events.py` o `views.py`.
4. Los módulos de datos usan `database.py` para SQLite y `core/filesystem.py` para las rutas del sistema de archivos.
5. Si una modificación tiene éxito, `api.py` notifica los canales definidos mediante `events.py`.

## Convenciones de código

Los identificadores internos de Python se escriben en inglés; los textos de interfaz y los comentarios explicativos se mantienen en español. Python se organiza por módulos y responsabilidades, sin regiones. Los nombres de campos, tablas, claves API y otros contratos existentes se mantienen sin cambios.

## Nota sobre la migración de contraseñas

`migrate_passwords.py` no aparece entre los archivos Python disponibles actualmente en `backend/`. El procedimiento que documente una ejecución con `python -m backend.migrate_passwords` solo será válido cuando ese módulo esté presente.
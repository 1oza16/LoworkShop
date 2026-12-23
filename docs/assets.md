# Recursos del frontend (`assets/`)

Esta carpeta contiene los archivos JavaScript y CSS de la interfaz, además de las bibliotecas JavaScript de terceros. La aplicación no tiene un paso de compilación del frontend.

## Recursos compartidos: `common/`

- `api.js`: centraliza las peticiones HTTP a la API, el manejo de errores de respuesta, la sesión y las suscripciones SSE.
- `image-upload.js`: crea el modal compartido para seleccionar, previsualizar y validar imágenes antes de guardarlas.
- `common.js`: utilidades compartidas de interfaz, como notificaciones, modales, confirmaciones, indicadores de carga, menús, helpers de formularios e imágenes y `renderPresenceAvatars()`, que muestra los avatares de los usuarios con una ficha abierta.
- `system-bars.js`: envía al móvil (app Flet) los colores superior e inferior de la página cada 400 ms para pintar las barras del sistema Android.
- `data-selector.js`: componente reutilizable independiente para convertir selects en tarjetas con buscador, selección única o múltiple y datos opcionales; enlaza automáticamente los selects existentes o creados dinámicamente y recupera los botones y modales serializados en hojas antiguas. Los recursos del modal se resuelven respecto al propio script.
- `sheet-metadata.js`: crea y controla el modal compartido “Cambiar datos” usado por Inicio y Hojas; cada vista proporciona el callback que refresca su listado después de guardar.
- La acción de compartir obtiene el PDF mediante `API.getSheetPdf()` y llama directamente a `navigator.share({ files })`; no abre un menú intermedio ni crea URLs `blob:`.
- Los botones flotantes del visor (descargar, compartir e imprimir) están dentro de `#pdfPreviewViewport` y solo se pueden usar con el permiso `sheet.pdf`, que el visor ya exige para abrirse. Descargar crea una URL `blob:` temporal con `<a download>`.
- `common.css`: estilos generales reutilizados en distintas vistas: botones, formularios, tarjetas, modales, notificaciones, selector reutilizable y componentes comunes. Los campos de kilometraje mantienen ancho completo y la unidad conserva 82 px al convertirse en el botón visual del selector.
- `variables.css`: define las variables CSS globales, principalmente colores del tema.

## Panel principal: `index/`

Cada vista del panel tiene su carpeta (`index/<vista>/`) con su JS y CSS. `index.js` y `index.css` son el shell común.

- `index.js`: inicia el panel, cambia entre vistas, controla el menú lateral (en móvil lo muestra a pantalla completa con animación de deslizamiento y lo cierra con `closeSidebar()`) y permite cerrar sesión.
- `index.css`: estilos de la estructura general del panel, la cabecera y la navegación lateral.
- `home.js`: carga y muestra la vista de inicio; gestiona el listado de fichas y las acciones para crearlas, abrirlas, editarlas o eliminarlas. Los datos de cliente, marca y modelo se eligen con el selector reutilizable. Al abrir el modal de nueva hoja se reinicia el formulario (selects vacíos, kilometraje en `km` y fecha de hoy). El hover de la imagen abre el PDF de la ficha.
- `home.css`: estilos del resumen de inicio, sus acciones y el listado de fichas.
- `viewer.js` y `viewer.css`: visor PDF.js en una ventana modal superpuesta, con navegación y zoom; muestra miniaturas bajo demanda en escritorio y las omite en móvil. También controla el preview global de imágenes usado por álbum y perfil.
- `album.js`: controla la biblioteca de marcas, modelos, fotos y portadas; incluye navegación, gestión de archivos y operaciones de creación, renombrado y eliminación. Solo las fotos muestran el icono de zoom y abren el preview de imagen.
- `album.css`: estilos de la vista del álbum, su navegación y sus controles.
- `calendar.js`: conecta FullCalendar con la API local, presenta primero un modal de información del evento y abre el formulario de edición solo cuando el servidor permite editarlo. Los jefes pueden cambiar el tipo del evento; los trabajadores mantienen la edición de sus privados. Permite crear eventos, asignar trabajadores con sus fotos de perfil, vincular y abrir fichas mediante el selector reutilizable, y mover o cambiar la duración de eventos. Presenta horas en `Europe/Madrid` y adapta el renderizado móvil.
- `calendar.css`: estilos del calendario, la diferenciación visual por tipo de evento, los eventos de día completo, el modal de eventos del día, la vista de información y el formulario de edición.
- `database.js`: muestra tablas y registros, aplica filtros y gestiona formularios para crear, editar o eliminar registros. Las relaciones de datos se eligen con el selector reutilizable.
- `database.css`: estilos de las tablas, sus registros, acciones y mensajes de error.
- `sheets.js`: prepara y representa la vista con el listado de fichas. El icono de zoom sobre la imagen abre el visor PDF de esa ficha.
- `sheets.css`: ajuste de estilo específico para el contenedor de la vista de fichas.
- `statistics.js`: carga los datos de estadísticas, gestiona filtros y calcula indicadores y gráficos con Chart.js.
- `statistics.css`: estilos de los filtros, indicadores y gráficos de estadísticas.
- `settings.js`: muestra los datos del usuario autenticado y, al activar “Editar perfil”, permite cambiar o eliminar la foto, actualizar el correo y cambiar la contraseña tras verificar la actual. La foto existente abre el preview de imagen.
- `settings.css`: presenta las opciones de edición separadas de los datos actuales, ubica las acciones de foto bajo la imagen y adapta el perfil a pantallas estrechas.

La sesión incluye los permisos del usuario. `index.js` usa esos permisos para ocultar vistas de la navegación, y los módulos de inicio, fichas y álbum ocultan las acciones no disponibles. El backend vuelve a validar cada operación; la visibilidad del frontend es solo una ayuda de interfaz.

En las listas de fichas, las acciones de PDF se muestran solo si la sesión tiene `sheet.pdf`. En la ficha, los botones de imprimir y limpiar formulario también se ocultan para el trabajador; el CSS de impresión bloquea la impresión del documento para ese rol. La copia HTML que se guarda restablece estas marcas al estado seguro para que no dependa del usuario que guardó la ficha.

## Editor de fichas: `sheet/`   

- `sheet.js`: inicializa comportamientos de la ficha, como el autoguardado y los campos relacionados de cliente, marca, modelo y unidad de kilometraje. Estos datos se eligen mediante el selector reutilizable. Mostrar u ocultar la mano de obra (`toggleLabor()`) cuenta como cambio.
- `save.js`: controla el estado del guardado, recopila los cambios de cabecera y contenido, y guarda la ficha automáticamente (400 ms tras el último cambio) o bajo demanda. Las interacciones dentro de `.modal-overlay` (álbum y buscador) no cuentan como cambios y el modal abierto se quita del HTML guardado y del PDF. Envía la revisión base y gestiona los conflictos 409. `pendingFields` guarda los campos con cambios sin sincronizar (id -> revisión); se marcan al cambiar y se quitan al guardar con éxito (`clearSavedFields`) o al recargar la versión remota. Si el guardado falla por otro motivo, muestra un toast y deja la barra en "Error en guardado". No guarda automáticamente mientras hay un diálogo de cambios remotos abierto.
- `collaboration.js`: colaboración en tiempo real de la ficha. Gestiona los avatares de presencia, el campo enfocado de otros usuarios (los selects se reportan por su botón visible y el selector de foto como `vehicle-image` mientras su modal está abierto), los cambios remotos (recarga si no hay cambios locales, también en el campo con foco, y diálogo si los hay) el diálogo de conflicto y el aviso de hoja eliminada (bloquea guardados y vuelve a la aplicación). Al abrir, se suscribe al canal antes de pedir el estado inicial para no perder cambios intermedios. Si la ficha ya no existe, muestra el aviso de hoja eliminada en lugar del de conflicto o de recarga. Todos usan `showChoiceDialog` de `common.js`. Los elementos de colaboración se quitan del clon antes de guardar (`removeCollaborationElements`), así no quedan avatares duplicados en la ficha guardada. Los campos de otro usuario con cambios pendientes (`typing`) muestran un contorno discontinuo pulsante (`.remote-field-typing` en `sheet.css`) hasta que se sincronizan; en los selects solo aparece mientras están pendientes. La visibilidad de la mano de obra se sincroniza con `setLaborVisible()` de `sheet.js`, que `applyRemoteSheet` llama con el estado de `#labor-section`.
- `editor.js`: implementa acciones de edición de texto, como copiar formato y cambiar el tamaño de fuente.
- `sheet-album.js`: permite elegir y administrar imágenes de la biblioteca de vehículos para usarlas en la ficha. Las marcas y modelos del modal de fotos y de gestión usan el selector reutilizable con buscador.
- `sheet.css`: define la presentación del documento, los campos editables, las herramientas de edición y los estilos de impresión.

## Inicio de sesión: `login/`

- `login/login.js`: envía las credenciales mediante la API, muestra errores y redirige según el estado de la sesión.
- `login/login.css`: estilos de la pantalla de inicio de sesión.

## Bibliotecas externas: `vendor/`

- `chart.umd.min.js`: versión empaquetada de Chart.js para los gráficos de estadísticas.
- `chart.LICENSE.md`: licencia de Chart.js.
- `fullcalendar.global.min.js`: versión empaquetada de FullCalendar para la vista de calendario.
- `fullcalendar-locales-all.global.min.js`: traducciones disponibles para FullCalendar.
- `fullcalendar.LICENSE.md`: licencia de FullCalendar.
- `pdfjs/`: runtime y worker de PDF.js 6.5.438 (Apache-2.0), con las fuentes estándar y sus avisos de licencia.

## Organización general

Las pantallas del panel cargan sus recursos desde `index/`; el editor de cada ficha utiliza `sheet/`. Los componentes y estilos compartidos pertenecen a `common/`. Las peticiones del frontend deben pasar por `common/api.js` para mantener centralizada la comunicación con el backend.

Los identificadores internos, incluidos los `id`, las clases CSS y los callbacks de las vistas activas, se escriben en inglés y deben mantenerse sincronizados entre HTML, CSS, JavaScript y backend. Los textos de interfaz y los comentarios explicativos se mantienen en español. Los archivos JavaScript largos usan regiones `//#region` breves en inglés para separar responsabilidades; no se usan regiones en Python ni en módulos cortos. Se mantienen los atributos inline HTML existentes.

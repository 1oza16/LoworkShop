## Creacion dinamica de datos desde los selectores

En los modales de seleccion ([data-selector.js](../assets/common/data-selector.js)) el jefe puede crear un dato nuevo (cliente, marca, modelo...) sin salir de la pantalla. Al crearlo, el selector se actualiza y queda seleccionado el dato nuevo.

- Solo disponible para usuarios con tipo `jefe`. La comprobacion debe hacerse tambien en el backend al crear el registro, no solo ocultando el boton.
- Cada selector que permita crear datos declara una opcion `onCreate` que reutiliza el modal de creacion ya existente de ese dato.
- Sin `onCreate` el selector se comporta como hasta ahora.
- Datos a valorar: pendiente de decidir si se incluye unidad u otros.

### Opciones para trabajar con modales anidados (pendiente de decidir)

Hoy, al abrir un modal desde otro, ambos quedan visibles apilados por `z-index`. Hay dos formas de resolverlo:

- **Opcion A: pila con ocultacion.** El modal padre se oculta (sin cerrarse ni perder su estado) mientras el hijo esta abierto. Al cerrar el hijo, ya sea cancelando, con la X o al completar la creacion, el padre vuelve a mostrarse. En `common.js` se gestiona una pila de modales y `openModal` no vacia los campos al restaurar un padre.
    - Ventaja: tras crear un dato, el selector vuelve solo con la lista actualizada y el dato seleccionado.
    - Inconveniente: hay que distinguir "abrir de nuevo" de "volver tras un hijo" en `data-selector.js`, para no reiniciar la seleccion en curso.

- **Opcion B: cerrar el padre.** Al abrir el hijo, el padre se cierra del todo. Al terminar, no se vuelve al padre.
    - Ventaja: cambio pequeño, sin pila.
    - Inconveniente: tras crear un dato el usuario tiene que volver a abrir el selector a mano, y se pierde lo que tuviera escrito en el padre.


Mejorar la forma en la que se traduce la vista de la base de datos. 

Agregar la inforacion de cuando fue modificada la ultima vez la hoja. (Views: Home y Sheets).

## Presencia de usuarios en hojas

Mostrar qué usuarios tienen cada hoja abierta, tanto en las cartas de Home y Sheets como dentro de la propia hoja.

- En cada carta se muestran los usuarios activos como avatares solapados, de forma que se vean parcialmente unos sobre otros. Si no hay usuarios, no se muestra nada.
- Cada avatar muestra la inicial del nombre del usuario. Si hay muchos, se muestra un contador con el resto.
- Dentro de la hoja se muestra la misma lista de usuarios presentes.
- La presencia es temporal: se guarda en memoria del servidor, nunca en la base de datos. Un usuario deja de contar como presente si no envía señales de actividad durante unos segundos, por ejemplo al cerrar la pestaña o perder la conexión.
- Las altas y bajas de presencia se propagan a las vistas abiertas en tiempo real, sin recargar la página.

## Iconos SVG dinámicos y tema claro/oscuro

Sustituir los iconos PNG actuales de la carpeta `icons/` por archivos SVG vectoriales para que cambien de color y estado al interactuar (hover, pulsación, activo) y se adapten automáticamente al tema claro u oscuro configurado por cada usuario.

- Reemplazar los `.png` por `.svg` dentro de `icons/`, usando una única colección open-source en toda la app para mantener coherencia visual (grosor de línea, esquinas y proporciones). Referencias valoradas: **Lucide** (estilo línea) o **Tabler Icons** (variantes `outline` y `filled`).
- Descargar el ZIP completo de la librería elegida (desde GitHub Releases) en una carpeta de referencia fuera de producción y copiar a `icons/` únicamente los SVG que se utilicen en la aplicación.
- Preparar cada SVG para heredar el color del contenedor con `currentColor` (sin colores hexadecimales fijos y manteniendo `viewBox="0 0 24 24"`):
  - Iconos de línea (`outline`): `fill="none"` y `stroke="currentColor"`.
  - Iconos rellenos (`filled`): `fill="currentColor"` y sin `stroke`.
  - Quitar `width` y `height` fijos si el tamaño se controla desde CSS.
- No renderizar los iconos dinámicos con `<img src="...">`, ya que el navegador aísla el SVG y no permite cambiarle el color mediante CSS (`color`, `fill`, `stroke`).
- Responsabilidades en frontend (JS vanilla):
  - **SVG:** define únicamente el trazado/dibujo.
  - **CSS:** aplica el color con variables (`currentColor`), las transiciones suaves y las animaciones/estados (`:hover`, `:active`, `.is-active`, `transform`, `@keyframes`).
  - **JS:** alterna las clases de estado, intercambia iconos cuando corresponda (por ejemplo, contorno a relleno o sol/luna) y gestiona el cambio de tema.
- Tema claro/oscuro configurable por usuario:
  - Definir la paleta con variables CSS en `:root` (modo claro) y sobrescribirla bajo `[data-theme="dark"]` (modo oscuro).
  - Usar `prefers-color-scheme` como valor inicial si el usuario todavía no ha guardado preferencia.
  - Aplicar el atributo `data-theme` desde un pequeño script síncrono en el `<head>` antes de renderizar el `<body>` para evitar el destello blanco (*FOUC*) al recargar en modo oscuro.

### Opciones para integrar los SVG (pendiente de decidir)

- **Opción A: CSS `mask-image`.** Se dejan los `.svg` sueltos en `icons/` y se muestran en un `<span>` usando el archivo como máscara (`mask` / `-webkit-mask`) con `background-color: currentColor`.
  - Ventaja: reutiliza la carpeta `icons/` tal cual sin editar el XML interno ni agrupar archivos.
  - Inconveniente: requiere servirse por HTTP/HTTPS (ya cubierto por el servidor actual) y no permite animar trazos individuales dentro del icono.

- **Opción B: Sprite SVG (`<symbol>` + `<use>`).** Agrupar los iconos usados en un único archivo `icons.svg` con etiquetas `<symbol>` identificadas por ID (definiendo `fill`/`stroke` dentro de cada símbolo para poder mezclar `outline` y `filled`).
  - Ventaja: un solo archivo en caché, HTML limpio y compatible con iconos de línea y relleno.
  - Inconveniente: requiere mantener actualizado el sprite (manualmente o con script) y servirse por HTTP/HTTPS (o inyectar el bloque oculto al inicio del `<body>`).

- **Opción C: SVG *inline*.** Insertar el código `<svg>...</svg>` directamente en el HTML o plantillas JS.
  - Ventaja: control total para animar partes concretas del icono y funciona incluso sin servidor (`file://`).
  - Inconveniente: genera más código repetido si un mismo icono se usa en muchas vistas.

### Pendiente de decidir

- Librería definitiva: **Lucide** (solo trazo) o **Tabler Icons** (`outline` + `filled`).
- Método de integración en JS vanilla: `mask-image`, sprite SVG (`icons.svg`) o SVG *inline*.
- Dónde persistir la preferencia de tema claro/oscuro: solo en `localStorage` del navegador o guardada por usuario en la base de datos.
- Qué iconos deben alternar variante visual al activarse (por ejemplo contorno a relleno en botones tipo favorito/guardado o sol/luna en el selector de tema).
- Si se mantiene una carpeta de referencia local del ZIP o se añade un script para generar/actualizar el sprite automáticamente.
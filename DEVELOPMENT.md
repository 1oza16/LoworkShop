# Guía de desarrollo — LoworkShop

Esta guía describe el flujo de trabajo actual para desarrollar, probar y empaquetar LoworkShop. Los comandos están pensados para Windows y deben ejecutarse desde la raíz del repositorio, salvo cuando se indique `mobile/`.

## 1. Estructura y herramientas

- `loworkshop.py`: punto de entrada de la aplicación de escritorio. Inicia el servidor HTTP local y el descubrimiento UDP.
- `backend/`: API HTTP, autenticación, base de datos, fichas, álbum y estadísticas.
- `core/`: rutas comunes del sistema de archivos y descubrimiento de servidores.
- `assets/`, `index.html`, `login.html`, `views/`, `sheets/` e `img/`: interfaz web y recursos estáticos.
- `database/loworkshop.db`: base de datos local SQLite.
- `loworkshop.spec`: configuración de PyInstaller para generar el ejecutable de escritorio.
- `mobile/`: cliente Android en Flet. Es un cliente para encontrar y abrir el servidor de escritorio, no reemplaza al servidor.
- `backend/requirements.txt`: dependencias Python del servidor.
- `mobile/pyproject.toml`: metadatos y dependencias del cliente móvil; `flet` y `flet-webview` deben permanecer en la misma versión.

El frontend usa JavaScript sin un paso de compilación. PDF.js 6.5.438 está vendorizado en `assets/vendor/pdfjs`; no requiere una instalación npm para ejecutar la aplicación. Al actualizarlo, sustituye el runtime, el worker y los recursos de fuentes desde la misma versión y conserva sus avisos de licencia. El servidor debe servir `.mjs` como JavaScript. Las peticiones HTTP del frontend se centralizan en `assets/common/api.js`; el enrutamiento de la API Python se centraliza en `backend/api.py`. La dependencia `tzdata` proporciona la zona `Europe/Madrid` a `zoneinfo` en Windows.

## 2. Preparar el entorno de escritorio

Requisitos:

- **Python 3.12** para el servidor de escritorio.
- **WeasyPrint** (incluido en `backend/requirements.txt`) para generar PDF. En Windows necesita además las librerías nativas de GTK 3 (Pango, Cairo y GDK-PixBuf); la forma recomendada es instalar el *GTK for Windows Runtime*. Si la generación de PDF falla, revisa la [documentación de instalación de WeasyPrint](https://doc.courtbouillon.org/weasyprint/stable/first_steps.html) para la versión instalada.

Desde PowerShell, en la raíz del repositorio:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r backend\requirements.txt
```

Si PowerShell impide activar el entorno, se puede invocar directamente `.\.venv\Scripts\python.exe` en lugar de `python`. Instala PyInstaller en este entorno cuando vayas a crear el ejecutable:

```powershell
python -m pip install pyinstaller
```

PyInstaller es una herramienta de empaquetado y no está incluida en `backend\requirements.txt`.

## 3. Ejecutar y probar la aplicación de escritorio

Con el entorno activado, desde la raíz:

```powershell
python loworkshop.py
```

El lanzador abre la interfaz en el navegador, sirve HTTP en el puerto `8000` e inicia el descubrimiento UDP en el puerto `9999`. Pulsa Enter en la consola para cerrar el servidor. Para acceder desde otro equipo de la red local, permite esos puertos en el firewall y usa la IP del equipo que ejecuta el servidor.

No hay un comando de pruebas automatizadas configurado en el repositorio. Antes de integrar cambios, comprueba manualmente los flujos afectados: apertura e inicio de sesión, peticiones de API, operaciones sobre datos y archivos, y generación de PDF cuando corresponda. Para cambios del frontend, verifica también la vista en el navegador y la consola de errores.

### Base de datos y migraciones

La aplicación usa SQLite en `database/loworkshop.db`. Antes de probar cambios de esquema o datos, conserva una copia de la base de datos que necesites mantener. No incluyas bases de datos reales o datos de usuarios en una distribución.

Las tablas internas del calendario se crean automáticamente al abrir una conexión SQLite; no requieren una migración manual. El backend usa `Europe/Madrid` para interpretar las fechas y horas de eventos.

Antes de probar cambios de esquema, conserva una copia de la base de datos. No existe actualmente un script de migración de contraseñas en `backend/`.

## 4. Crear el ejecutable de Windows con PyInstaller

Desde la raíz, con el entorno de escritorio activado y PyInstaller instalado:

```powershell
pyinstaller --clean --noconfirm loworkshop.spec
```

El ejecutable generado es `dist\loworkshop.exe`. Durante el desarrollo puedes moverlo a la raíz del repositorio; `Create ZIP.bat` busca primero `dist\loworkshop.exe` y después `loworkshop.exe` en la raíz. La especificación actual produce un ejecutable de un solo archivo, pero la aplicación también necesita sus recursos y datos externos. Ejecuta el EXE desde una carpeta que contenga la estructura de recursos esperada (`assets/`, `views/`, `sheets/templates/`, `img/` y, según el contenido de la versión, `database/` y `storage/`). No asumas que copiar únicamente el EXE constituye una distribución completa.

Después de compilar:

1. Comprueba que `dist\loworkshop.exe` existe.
2. Prueba el ejecutable desde una carpeta de distribución, no solo desde la raíz del repositorio.
3. Confirma que carga la interfaz, permite iniciar sesión y genera PDF.
4. Comprueba que los cambios en datos se guardan en la ubicación esperada y que el servidor se cierra correctamente.

`Create ZIP.bat` es una herramienta local (ignorada por git) que prepara un ZIP con el EXE y los recursos seleccionados. Antes de usarlo, verifica que su versión (`VERSION`) coincide con la versión que se va a publicar, que existe `dist\windows` y que la base de datos y los datos que copie son los adecuados para distribución. Revisa el contenido final del ZIP antes de entregarlo.

## 5. Crear el APK con Flet

El cliente móvil tiene un entorno y dependencias independientes de los de escritorio. Desde la raíz:

```powershell
Set-Location mobile
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -e .
```

`mobile/pyproject.toml` fija Flet y `flet-webview` en la versión `1.0.4`. Mantén ambas versiones alineadas y modifica sus dependencias allí, no en `backend\requirements.txt`.

Con los requisitos de compilación Android configurados para Flet (incluidos Java/JDK y Android SDK, según la versión de Flet y el equipo), genera el APK desde `mobile/`:

```powershell
flet build apk -o ..\dist\android
```

Sigue las indicaciones del comando si solicita instalar o configurar componentes del SDK. El APK final se genera en `dist/android/`; los archivos intermedios de compilación pueden permanecer en `mobile/build/`. Prueba el APK en un dispositivo Android.

El cliente busca el servidor LoworkShop en la red local mediante difusión UDP (`9999`) y abre el servidor HTTP (`8000`) en un WebView. Para probarlo, ejecuta primero el servidor de escritorio en un equipo de la misma red y permite el tráfico necesario en el firewall. El cliente está configurado para aceptar HTTP sin cifrar en la red local; evita usarlo en redes no confiables o exponer el servidor directamente a Internet.

La compartición de PDF llama directamente a `navigator.share({ files })` y no crea enlaces ni URLs `blob:`. El resultado depende de que el navegador o WebView admita Web Share con adjuntos; si no los admite, informa al usuario sin navegar a un fichero local.

## 6. Flujo de trabajo recomendado

1. Revisa los cambios pendientes y conserva los cambios locales de otras tareas.
2. Haz cambios pequeños en el módulo correspondiente y respeta las responsabilidades existentes.
3. Mantén las llamadas API del frontend en `assets/common/api.js` y la recepción/enrutamiento HTTP en `backend/api.py`.
4. Ejecuta la aplicación y verifica manualmente los flujos afectados.
5. Si el cambio afecta al empaquetado, valida tanto el ejecutable como la estructura de distribución; para cambios móviles, recompila y prueba el APK.
6. Revisa `git diff` y no incluyas entornos virtuales, carpetas de compilación, APKs, credenciales ni datos locales.
7. Para cambios importantes, migraciones o errores recurrentes, registra en `MEMORY.md` las decisiones y el estado de la implementación. Actualiza esta guía cuando cambien los pasos, herramientas o requisitos de desarrollo.

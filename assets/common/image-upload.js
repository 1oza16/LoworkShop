function createImageUploadModal(root, onSave) {
    root.insertAdjacentHTML("beforeend", `
        <div class="modal-overlay" id="overlay-image-upload">
            <div class="modal-box album">
                <div class="modal-header">
                    <div class="icon-frame">
                        <img src="img/favicon.ico" alt="LoworkShop" width="30">
                    </div>
                    <h3 id="image-upload-title"></h3>
                    <button class="modal-close" type="button" aria-label="Cerrar">
                        <img src="img/icons/cancel-white.png" alt="">
                    </button>
                </div>
                <div class="modal-body">
                    <div class="form-group" id="image-upload-name-group">
                        <label class="form-label" for="image-upload-name"></label>
                        <input type="text" id="image-upload-name" class="form-input">
                    </div>
                    <div class="form-group" id="image-upload-url-group">
                        <label class="form-label" for="image-upload-url">URL de la imagen</label>
                        <input type="url" id="image-upload-url" class="form-input" placeholder="https://...">
                    </div>
                    <div class="modal-preview-label">Vista previa de la imagen</div>
                    <div class="modal-preview" id="image-upload-preview"></div>
                    <div class="modal-footer">
                        <button class="btn-cancel" type="button">Cancelar</button>
                        <button class="btn-action" id="image-upload-local" type="button">Añadir archivo local</button>
                        <button class="btn-primary" id="image-upload-save" type="button"></button>
                    </div>
                </div>
                <input type="file" id="image-upload-file" accept="image/*" hidden>
            </div>
        </div>
    `);

    const modal = root.querySelector("#overlay-image-upload");
    const title = root.querySelector("#image-upload-title");
    const nameGroup = root.querySelector("#image-upload-name-group");
    const nameLabel = nameGroup.querySelector("label");
    const nameInput = nameGroup.querySelector("input");
    const urlGroup = root.querySelector("#image-upload-url-group");
    const urlInput = root.querySelector("#image-upload-url");
    const preview = root.querySelector("#image-upload-preview");
    const fileInput = root.querySelector("#image-upload-file");
    const localButton = root.querySelector("#image-upload-local");
    const saveButton = root.querySelector("#image-upload-save");
    const controller = new AbortController();
    let options = {};

    function showPlaceholder(message = "Selecciona una imagen") {
        preview.replaceChildren();
        const label = document.createElement("span");
        label.textContent = message;
        preview.appendChild(label);
    }

    function showPreview(source) {
        preview.replaceChildren();
        const image = document.createElement("img");
        image.alt = "Vista previa";
        image.src = source;
        image.addEventListener("error", () => {
            showPlaceholder("No se pudo cargar la imagen.");
        }, { once: true });
        preview.appendChild(image);
    }

    function setUrlPreview() {
        const url = urlInput.value.trim();
        if (!url) {
            showPlaceholder();
            return;
        }

        const extension = getImageExtensionFromUrl(url);
        let parsedUrl;
        try {
            parsedUrl = new URL(url);
        } catch {
            showPlaceholder("La URL de la imagen no es válida.");
            return;
        }

        if (
            !extension
            || !options.allowedExtensions.includes(extension)
            || !["http:", "https:"].includes(parsedUrl.protocol)
        ) {
            showPlaceholder("La URL no tiene un formato de imagen permitido.");
            return;
        }

        showPreview(parsedUrl.href);
    }

    async function getImagePayload() {
        const url = urlInput.value.trim();
        const file = fileInput.files[0];

        if (options.allowUrl && url) {
            const extension = getImageExtensionFromUrl(url);
            if (
                !extension
                || !options.allowedExtensions.includes(extension)
            ) {
                throw new Error("La URL no tiene un formato de imagen permitido.");
            }
            return { source: "url", value: url, extension };
        }

        if (!file) {
            throw new Error("Selecciona una imagen o introduce una URL válida.");
        }

        const extension = getImageExtensionFromName(file.name);
        if (!extension || !options.allowedExtensions.includes(extension)) {
            throw new Error("El archivo tiene un formato de imagen no permitido.");
        }
        if (options.maxFileBytes && file.size > options.maxFileBytes) {
            throw new Error("La imagen no puede superar los 5 MB.");
        }

        return {
            source: "base64",
            value: await fileToBase64(file),
            extension,
            contentType: file.type || ""
        };
    }

    function open(settings) {
        options = {
            allowUrl: settings.allowUrl !== false,
            allowedExtensions: settings.allowedExtensions || getValidImageExtensions(),
            maxFileBytes: settings.maxFileBytes || 0
        };
        title.textContent = settings.title;
        nameGroup.style.display = settings.nameRequired ? "" : "none";
        nameLabel.textContent = settings.nameLabel || "Nombre de la imagen";
        nameInput.placeholder = settings.namePlaceholder || "";
        nameInput.value = "";
        urlGroup.style.display = options.allowUrl ? "" : "none";
        urlInput.value = "";
        fileInput.value = "";
        fileInput.accept = options.allowedExtensions.join(",");
        localButton.textContent = settings.localButtonLabel || "Añadir archivo local";
        saveButton.textContent = settings.saveLabel || "Guardar";
        saveButton.disabled = false;
        showPlaceholder();
        modal.classList.add("visible");
        if (!isMobileTouchDevice()) {
            (settings.nameRequired ? nameInput : options.allowUrl ? urlInput : fileInput).focus();
        }
    }

    function close() {
        modal.classList.remove("visible");
    }

    urlInput.addEventListener("input", () => {
        fileInput.value = "";
        setUrlPreview();
    }, { signal: controller.signal });

    fileInput.addEventListener("change", () => {
        const file = fileInput.files[0];
        if (!file) {
            showPlaceholder();
            return;
        }

        const extension = getImageExtensionFromName(file.name);
        if (
            !extension
            || !options.allowedExtensions.includes(extension)
            || (options.maxFileBytes && file.size > options.maxFileBytes)
        ) {
            fileInput.value = "";
            showPlaceholder("El archivo no cumple los requisitos de imagen.");
            toast("El archivo no cumple los requisitos de imagen.", true);
            return;
        }

        urlInput.value = "";
        const reader = new FileReader();
        reader.onload = () => showPreview(reader.result);
        reader.onerror = () => {
            showPlaceholder("No se pudo leer el archivo.");
            toast("No se pudo leer el archivo.", true);
        };
        reader.readAsDataURL(file);
    }, { signal: controller.signal });

    localButton.addEventListener("click", () => fileInput.click(), {
        signal: controller.signal
    });

    saveButton.addEventListener("click", async () => {
        if (saveButton.disabled) {
            return;
        }
        if (options.allowUrl && urlInput.value.trim()) {
            setUrlPreview();
            if (!preview.querySelector("img")) {
                toast("Introduce una URL de imagen válida.", true);
                return;
            }
        }

        const name = nameInput.value.trim();
        if (nameGroup.style.display !== "none" && !name) {
            toast("El nombre es obligatorio.", true);
            nameInput.focus();
            return;
        }

        saveButton.disabled = true;
        try {
            const image = await getImagePayload();
            const saved = await onSave({ image, name });
            if (saved !== false) {
                close();
            }
        } catch (error) {
            console.error("Error guardando imagen:", error);
            toast(error.message || "No se pudo guardar la imagen.", true);
        } finally {
            saveButton.disabled = false;
        }
    }, { signal: controller.signal });

    return {
        open,
        close,
        destroy() {
            controller.abort();
            modal.remove();
        }
    };
}

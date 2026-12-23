let albumRoot = null;
let albumController = null;
let indexCars = null;
let indexCovers = null;
let currentBrand = null;
let currentModel = null;
let coverReturnState = null;
let renameTarget = null;
let imageModalContext = {
    type: null,
    brand: null,
    model: null
};
let albumHistory = [{ brand: null, model: null }];
let historyPosition = 0;

let indicator = null;
let imageUploader = null;

function Album() {

    function mount(root) {
        albumRoot = root;
        albumController = new AbortController();

        indicator = root.querySelector(".indicator");
        imageUploader = createImageUploadModal(albumRoot, ({ image, name }) => {
            if (imageModalContext.type === "cover") {
                return saveCover(imageModalContext, image);
            }
            return savePhoto(imageModalContext, image, name);
        });
        const backArrowBtn = root.querySelector("#back");
        const forwardArrowBtn = root.querySelector("#forward");
        const homeBtn = root.querySelector("#home");

        const modalRenameBtn = root.querySelector("#rename-btn");
        const newItemBtn = root.querySelector("#new-item");
        const createItemBtn = root.querySelector("#create-item-btn");

        modalRenameBtn.addEventListener(
            "click",
            renameAlbumItem,
            { signal: albumController.signal }
        );

        backArrowBtn.addEventListener(
            "click",
            back,
            { signal: albumController.signal }
        );

        forwardArrowBtn.addEventListener(
            "click",
            forward,
            { signal: albumController.signal }
        );

        homeBtn.addEventListener(
            "click",
            renderBrands,
            { signal: albumController.signal }
        );

        window.addEventListener(
            "mouseup",
            manageMouseButton,
            { signal: albumController.signal }
        );

        API.subscribe(
            "album",
            reloadCurrentAlbumView,
            albumController.signal
        );

        newItemBtn.addEventListener(
            "click",
            () => {
                const context = getCreateContext();

                if (context.modalType === "image") {
                    openImageModal("photo", {
                        brand: context.brand,
                        model: context.model
                    });
                    return;
                }

                openModal("new-folder");
            },
            { signal: albumController.signal }
        );

        createItemBtn.addEventListener(
            "click",
            createFolder,
            { signal: albumController.signal }
        );

        root.querySelector("#search-input").addEventListener(
            "input",
            filterAlbumCards,
            { signal: albumController.signal }
        );

        document.addEventListener(
            "dropdownAction",
            (event) => {
                const { action, container } = event.detail;

                const card = container?.closest(".card");
                const currentName = card?.querySelector(".card-name")?.textContent?.trim() || "";

                if (action === "cover") {
                    coverReturnState = {
                        brand: currentBrand,
                        model: currentModel
                    };

                    currentBrand = card?.dataset.marca ?? null;
                    currentModel = card?.dataset.modelo ?? null;
                    openImageModal("cover", {
                        brand: currentBrand,
                        model: currentModel
                    });
                }

                if (action === "rename") {
                    renameTarget = getRenameTarget(card, currentName);
                    openModal(action);

                    const actualNameInp = albumRoot.querySelector("#actual-name");
                    actualNameInp.value = renameTarget.oldName;

                    const newNameInp = albumRoot.querySelector("#new-name");
                    newNameInp.value = "";
                    if (!isMobileTouchDevice()) {
                        newNameInp.focus();
                    }
                }

                if(action === "eliminate-cover") {
                    eliminateCover(
                        card?.dataset.marca ?? null,
                        card?.dataset.modelo ?? null,
                        currentName
                    );
                }

                if(action === "download") {
                    downloadImage(
                        card?.dataset.imageId ?? null,
                        currentName
                    );
                }

                if(action === "share") {
                    shareImage(
                        card?.dataset.imageId ?? null,
                        currentName
                    );
                }

                if(action === "eliminate-image") {
                    eliminateImage(
                        card?.dataset.imageId ?? null,
                        currentName
                    );
                }

                if (action === "eliminate-folder") {
                    eliminateFolder(card, currentName);
                }
            },
            { signal: albumController.signal }
        );

        loadAlbum();
    }

    function unmount() {
        albumController?.abort();
        imageUploader?.destroy();

        albumController = null;
        albumRoot = null;
        imageUploader = null;
    }

    return {
        mount,
        unmount
    };

}

function filterAlbumCards() {
    const grid = albumRoot.querySelector("#grid");
    const query = albumRoot.querySelector("#search-input").value.toLowerCase().trim();
    const cards = [...grid.querySelectorAll(".card")];
    let visibleCount = 0;

    cards.forEach(card => {
        const name = card.querySelector(".card-name")?.textContent.toLowerCase() ?? "";
        const isMatch = name.includes(query);

        card.style.display = isMatch ? "" : "none";
        visibleCount += isMatch ? 1 : 0;
    });

    grid.querySelector(".search-empty")?.remove();

    if (cards.length > 0 && visibleCount === 0) {
        grid.insertAdjacentHTML(
            "beforeend",
            `<div class="empty-state search-empty">No se encontraron resultados.</div>`
        );
    }
}

function updateSearchPlaceholder(brand, model) {
    const searchInput = albumRoot?.querySelector("#search-input");

    if (!searchInput) return;

    if (model) {
        searchInput.placeholder = "Buscar imágenes...";
    } else if (brand) {
        searchInput.placeholder = "Buscar modelos...";
    } else {
        searchInput.placeholder = "Buscar marcas...";
    }
}

function manageMouseButton(e) {
    if (e.button === 3) {
        back();
    }

    if (e.button === 4) {
        forward();
    }
}

//#region Render

async function loadAlbum() {

    try {
        await loadAlbumIndexes();
        renderBrands();
    } catch (error) {
        console.error("Error cargando datos del álbum:", error);
    }
}

async function loadAlbumIndexes() {
    const [cars, covers] = await Promise.all([
        API.getIndexCars(),
        API.getIndexCovers()
    ]);

    indexCars = cars;
    indexCovers = covers;
}

async function reloadCurrentAlbumView() {
    const root = albumRoot;
    const brand = currentBrand;
    const model = currentModel;

    try {
        await loadAlbumIndexes();
        if (albumRoot !== root) {
            return;
        }

        if (brand && indexCars?.[brand]) {
            if (model && indexCars[brand][model]) {
                renderImages(brand, model, false);
            } else {
                renderModels(brand, false);
            }
            return;
        }

        renderBrands();
    } catch (error) {
        console.error("Error actualizando el álbum:", error);
    }
}

function getCreateContext() {
    if (!currentBrand && !currentModel) {
        return { action: "brand", modalType: "new-folder" };
    }

    if (currentBrand && !currentModel) {
        return { action: "model", modalType: "new-folder", brand: currentBrand };
    }

    return { action: "photo", modalType: "image", brand: currentBrand, model: currentModel };
}

function updateCreateButton() {
    if (!albumRoot) {
        return;
    }

    const button = albumRoot.querySelector("#new-item");
    const context = getCreateContext();
    const labels = {
        brand: "Nueva marca",
        model: "Nuevo modelo",
        photo: "Nueva foto"
    };

    if (!button) {
        return;
    }

    button.style.display = API.hasPermission(
        context.action === "photo" ? "album.add" : "album.folders"
    ) ? "" : "none";

    const label = button.querySelector("span");
    if (label) {
        label.textContent = labels[context.action] || "Nuevo";
    }
}

function albumAction(permission, action, label) {
    if (!API.hasPermission(permission)) {
        return "";
    }

    return `
        <button class="dropdown-item" data-action="${action}">
            <span>${label}</span>
        </button>
    `;
}

function renderBrands() {
    currentBrand = null;
    currentModel = null;
    updateBreadcrumbs();
    const grid = albumRoot.querySelector("#grid");

    grid.innerHTML = "";

    if (!indexCars || Object.keys(indexCars).length === 0) {
        grid.innerHTML = `
            <div class="empty-state">
                No hay marcas disponibles.
            </div>
        `;
        updateCreateButton();
        return;
    }

    Object.keys(indexCars).forEach(brand => {

        const card = document.createElement("div");

        card.className = "card";
        card.dataset.marca = brand;

        card.innerHTML = `
            <div class="card-image">
                <img src="" alt="${brand}" class="card-image-thumbnail">
            </div>
            <div class="card-info">
                <div class="card-name">${capitalize(brand)}</div>
                <div class="dropdown-menu-container">
                    <button class="btn-options" type="button">
                        <img src="img/icons/options.png" alt="Options" class="icon">
                    </button>
                    <div class="dropdown-menu">
                        <span class="dropdown-title">Opciones de carpeta</span>
                        ${albumAction("album.rename", "rename", "Renombrar")}
                        ${albumAction("album.add", "cover", "Agregar portada")}
                        ${albumAction("album.delete", "eliminate-cover", "Eliminar portada")}
                        ${albumAction("album.delete", "eliminate-folder", "Eliminar carpeta")}
                    </div>
                </div>
            </div>
        `;

        const image = card.querySelector(".card-image-thumbnail");
        const cover = indexCovers?.[brand]?.portada;
        
        if (cover) {
            image.src = cover;
        } else {
            image.src = "img/icons/folder.png";
        }

        card.addEventListener(
            "click",
            (e) => {
                if (e.target.closest(".dropdown-menu-container")) {
                    return;
                }

                renderModels(brand);
            },
            { signal: albumController.signal }
        );

        grid.appendChild(card);
    });

    updateCreateButton();
    filterAlbumCards();
}

function renderModels(brand, saveHistory = true) {
    currentBrand = brand;
    currentModel = null;
    updateBreadcrumbs(brand);

    if (saveHistory) {
        saveStateHistory(brand, null);
    }

    const models = indexCars?.[brand];
    const grid = albumRoot.querySelector("#grid");

    if (!models || models.length === 0) {
        grid.innerHTML = `
            <div class="empty-state">
                No hay modelos disponibles de la marca ${capitalize(brand)}.
            </div>
        `;
        updateCreateButton();
        return;
    }

    grid.innerHTML = "";

    Object.keys(models).forEach(model => {
        const card = document.createElement("div");

        card.className = "card";
        card.dataset.marca = brand;
        card.dataset.modelo = model;

        card.innerHTML = `
            <div class="card-image">
                <img src="" alt="${model}" class="card-image-thumbnail">
            </div>
            <div class="card-info">
                <div class="card-name">${capitalize(model)}</div>
                <div class="dropdown-menu-container">
                    <button class="btn-options" type="button">
                        <img src="img/icons/options.png" alt="Options" class="icon">
                    </button>
                    <div class="dropdown-menu">
                        <span class="dropdown-title">Opciones de carpeta</span>
                        ${albumAction("album.rename", "rename", "Renombrar")}
                        ${albumAction("album.add", "cover", "Agregar portada")}
                        ${albumAction("album.delete", "eliminate-cover", "Eliminar portada")}
                        ${albumAction("album.delete", "eliminate-folder", "Eliminar carpeta")}
                    </div>
                </div>
            </div>
        `;

        const image = card.querySelector(".card-image-thumbnail");
        const conver = indexCovers?.[brand]?.modelos?.[model];

        if (conver) {
            image.src = conver;
        } else {
            image.src = "img/icons/folder.png";
        }

        card.addEventListener(
            "click",
            (e) => {
                if (e.target.closest(".dropdown-menu-container")) {
                    return;
                }

                renderImages(brand, model);
            },
            { signal: albumController.signal }
        );

        grid.appendChild(card);
    });

    updateCreateButton();
    filterAlbumCards();
}

function renderImages(brand, model, saveHistory = true) {
    currentBrand = brand;
    currentModel = model;
    updateBreadcrumbs(brand, model);

    if (saveHistory) {
        saveStateHistory(brand, model);
    }

    const images = indexCars?.[brand]?.[model];
    const grid = albumRoot.querySelector("#grid");

    if (!images || Object.keys(images).length === 0) {
        grid.innerHTML = `
            <div class="empty-state">
                No hay imagenes disponibles del modelo ${capitalize(model)}.
            </div>
        `;
        updateCreateButton();
        return;
    }

    grid.innerHTML = "";

    images.forEach(image => {

        const card = document.createElement("div");

        card.className = "card";
        card.dataset.imageId = image.id;

        card.innerHTML = `

            <div class="card-image">
                <img src="${API.getImage(image.id)}" alt="${image.nombre}" class="card-image-thumbnail">
                <button
                    class="card-image-zoom"
                    type="button"
                    aria-label="Ver imagen ${image.nombre}"
                >
                    <span class="icon-frame">
                        <img src="img/icons/zoom.png" alt="" class="icon">
                    </span>
                </button>
            </div>
            <div class="card-info">
                <div class="card-name">${image.nombre}</div>
                <div class="dropdown-menu-container">
                    <button class="btn-options" type="button">
                        <img src="img/icons/options.png" alt="Options" class="icon">
                    </button>
                    <div class="dropdown-menu">
                        <span class="dropdown-title">Opciones de imagen</span>
                        ${albumAction("album.rename", "rename", "Renombrar")}
                        <button class="dropdown-item" data-action="share">
                            <span>Compartir</span>
                        </button>
                        <button class="dropdown-item" data-action="download">
                            <span>Descargar</span>
                        </button>
                        ${albumAction("album.delete", "eliminate-image", "Eliminar imagen")}
                    </div>
                </div>
            </div>
        `;

        card.querySelector(".card-image-zoom").addEventListener(
            "click",
            event => {
                event.stopPropagation();
                ImagePreview.open(
                    API.getImage(image.id),
                    image.nombre,
                    event.currentTarget
                );
            }
        );

        grid.appendChild(card);
    });

    updateCreateButton();
    filterAlbumCards();
}
//#endregion

//#region Folder

async function createFolder() {
    const nameInput = albumRoot.querySelector("#new-folder-name");
    const name = nameInput.value.trim();
    const context = getCreateContext();
    const type = context.action === "model" ? "model" : "brand";
    const brand = context.brand || null;
    const model = context.model || null;

    if (!name) {
        toast("El nombre de la carpeta no puede estar vacío.", true);
        nameInput.focus();
        return;
    }

    try {
        try {
            await API.createAlbumFolder(type, brand, name);
        } catch (error) {
            if (!error.conflict) {
                throw error;
            }
            if (!API.hasPermission("album.delete")) {
                throw new Error("No tienes permiso para reemplazar una carpeta existente.");
            }

            const overwrite = await showConfirmation(
                "SOBREESCRIBIR CARPETA",
                `La carpeta "${name}" ya existe. Si continúas, se eliminarán sus fotos, subcarpetas y portadas. ¿Deseas reemplazarla?`
            );

            if (!overwrite) {
                nameInput.focus();
                return;
            }

            await API.createAlbumFolder(type, brand, name, true);
        }

        [indexCars, indexCovers] = await Promise.all([
            API.getIndexCars(),
            API.getIndexCovers()
        ]);

        if (type === "model") {
            renderModels(brand, false);
        } else if (brand) {
            renderModels(brand, false);
        } else {
            renderBrands();
        }

        closeModal("new-folder");
        toast(`Carpeta ${name} creada correctamente.`);
    } catch (error) {
        console.error("Error creando carpeta:", error);
        toast(error.message || "No se pudo crear la carpeta.", true);
    }
}

async function eliminateFolder(card, folderName) {
    const type = card?.dataset.modelo ? "model" : "brand";
    const brand = card?.dataset.marca ?? null;
    const model = card?.dataset.modelo ?? null;

    if (!brand) {
        toast("No se pudo identificar la carpeta que se va a eliminar.", true);
        return;
    }

    const contents = type === "brand"
        ? "Se eliminará la marca, modelos fotos, y portada."
        : "Se eliminará el modelo, sus fotos y portada.";

    const confirmed = await showConfirmation(
        "ELIMINAR CARPETA",
        `¿Deseas eliminar "${folderName}"? ${contents}`
    );

    if (!confirmed) {
        return;
    }

    try {
        await API.eliminateAlbumFolder(type, brand, model);

        [indexCars, indexCovers] = await Promise.all([
            API.getIndexCars(),
            API.getIndexCovers()
        ]);

        if (currentBrand) {
            renderModels(currentBrand, false);
        } else {
            renderBrands();
        }

        toast(`Carpeta ${folderName} eliminada correctamente.`);
    } catch (error) {
        console.error("Error eliminando carpeta:", error);
        toast(error.message || "No se pudo eliminar la carpeta.", true);
    }
}

//#endregion

//#region Covers

async function saveCover(context, image) {
    const brand = context?.brand ?? currentBrand;
    const model = context?.model ?? currentModel;
    const tipo = model === null || model === undefined ? "marca" : "modelo";

    try {
        if (!brand) {
            throw new Error("No se ha podido identificar la marca de la portada.");
        }

        await API.saveCover(tipo, brand, model || "", {
            origen: image.source,
            valor: image.value,
            extension: image.extension,
            content_type: image.contentType || ""
        });

        indexCovers = await API.getIndexCovers();

        const state = coverReturnState;
        coverReturnState = null;

        if (!state?.brand) {
            renderBrands();
        } else if (state.model === null) {
            renderModels(state.brand, false);
        } else {
            renderImages(state.brand, state.model, false);
        }

        toast(`Nueva portada de ${tipo} guardada.`);
        return true;
    } catch (error) {
        console.error("Error guardando portada:", error);
        toast(error.message || "No se ha podido guardar la portada", true);
        return false;
    }
}

async function savePhoto(context, image, baseName) {
    const brand = context?.brand ?? currentBrand;
    const model = context?.model ?? currentModel;

    if (!baseName) {
        toast("El nombre de la imagen es obligatorio.", true);
        return false;
    }

    if (!brand || !model) {
        toast("No se pudo identificar el modelo donde guardar la foto.", true);
        return false;
    }

    try {
        const payloadName = baseName.replace(/\.[^.]+$/, "");
        const imagePayload = {
            origen: image.source,
            valor: image.value,
            extension: image.extension
        };

        try {
            await API.savePhoto(brand, model, payloadName, imagePayload, false);
        } catch (error) {
            if (!error.conflict) {
                throw error;
            }
            if (!API.hasPermission("album.delete")) {
                throw new Error("No tienes permiso para reemplazar una foto existente.");
            }

            const overwrite = await showConfirmation(
                "SOBREESCRIBIR IMAGEN",
                `La imagen "${payloadName}${image.extension}" ya existe. ¿Deseas reemplazarla?`
            );

            if (!overwrite) {
                return false;
            }

            await API.savePhoto(brand, model, payloadName, imagePayload, true);
        }

        [indexCars, indexCovers] = await Promise.all([
            API.getIndexCars(),
            API.getIndexCovers()
        ]);

        renderImages(brand, model, false);
        toast("Foto guardada correctamente.");
        return true;
    } catch (error) {
        console.error("Error guardando foto:", error);
        toast(error.message || "No se pudo guardar la foto.", true);
        return false;
    }
}

async function eliminateCover(brand, model, currentName) {
    const state = {
        brand: currentBrand,
        model: currentModel
    };

    let confirm = await showConfirmation(`BORRAR PORTADA`, `¿Estas seguro que deseas borrar la portada de ${currentName}?`);

    if(!confirm) {
        return;
    }

    const type = model === null ? "marca" : "modelo";

    
    try {
        await API.eliminateCover(type, brand, model || "");
        indexCovers = await API.getIndexCovers();

        if (!state.brand) {
            renderBrands();
        } else if (state.model === null) {
            renderModels(state.brand, false);
        } else {
            renderImages(state.brand, state.model, false);
        }

        toast("Portada eliminada correctamente");
    } catch (error) {
        console.error("Error eliminando portada:", error);
        toast("No se ha podido eliminar la portada", true);
    }
}

const IMAGE_MIME_TYPES = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif"
};

async function sendImageToNative(action, imageId, imageName) {
    const extension = imageName.split(".").pop().toLowerCase();
    const mimeType = IMAGE_MIME_TYPES[extension];
    const imageData = await getBinary(API.getImage(imageId));
    await sendFileToNative(action, imageName, mimeType, imageData);
}

async function shareImage(imageId, imageName) {
    if (!imageId) {
        return;
    }

    try {
        if (isAndroidWebView()) {
            await sendImageToNative("share", imageId, imageName);
            return;
        }

        const extension = imageName.split(".").pop().toLowerCase();
        const mimeType = IMAGE_MIME_TYPES[extension];
        const imageData = await getBinary(API.getImage(imageId));
        const file = new File([imageData], imageName, { type: mimeType });
        const shareData = { title: imageName, files: [file] };

        if (
            navigator.share
            && (!navigator.canShare || navigator.canShare(shareData))
        ) {
            await navigator.share(shareData);
            return;
        }

        toast("Este entorno no permite compartir imágenes.", true);
    } catch (error) {
        if (error.name !== "AbortError") {
            console.error("Error compartiendo la imagen:", error);
            toast("No se pudo compartir la imagen.", true);
        }
    }
}

async function downloadImage(imageId, imageName) {
    if (!imageId) {
        return;
    }

    if (isAndroidWebView()) {
        try {
            await sendImageToNative("save", imageId, imageName);
        } catch (error) {
            console.error("Error guardando la imagen:", error);
            toast("No se pudo guardar la imagen.", true);
        }
        return;
    }

    const link = document.createElement("a");
    link.href = API.getImage(imageId);
    link.download = imageName;
    document.body.appendChild(link);
    link.click();
    link.remove();
}

async function eliminateImage(imageId, imageName) {
    const state = {
        brand: currentBrand,
        model: currentModel
    };

    const confirm = await showConfirmation("ELIMINAR IMAGEN", `¿Deseas eliminar la imagen "${imageName}"?`);

    if (!confirm)
        return;

    try {
        if (!imageId || !state.brand || !state.model) {
            throw new Error("No se pudo identificar la imagen que se va a eliminar.");
        }

        await API.eliminateImage(imageId);
        indexCars = await API.getIndexCars();
        renderImages(state.brand, state.model, false);

        toast("Imagen eliminada correctamente.");

    } catch (error) {
        console.error(error);
        toast("No se pudo eliminar la imagen.", true);
    }
}

//#endregion

//#region Rename

async function renameAlbumItem() {
    const newNameInp = albumRoot.querySelector("#new-name");
    const newName = newNameInp.value.trim();

    if (!newName) {
        toast("El nuevo nombre no puede estar vacío.", true);
        newNameInp.focus();
        return;
    }

    if (!renameTarget) {
        toast("No se pudo identificar el elemento que se va a renombrar.", true);
        return;
    }

    try {
        const renamed = await sendRename(renameTarget, newName);
        
        if (!renamed) {
            newNameInp.focus();
            return;
        }

        [indexCars, indexCovers] = await Promise.all([
            API.getIndexCars(),
            API.getIndexCovers()
        ]);

        updateRenameHistory(renameTarget, renamed.newName);

        if (renameTarget.type === "brand") {
            renderBrands();
        } else if (renameTarget.type === "model") {
            renderModels(renameTarget.brand, false);
        } else {
            renderImages(renameTarget.brand, renameTarget.model, false);
        }

        renameTarget = null;
        closeModal("rename");
        toast("Elemento renombrado correctamente.");
    } catch (error) {
        console.error("Error renombrando elemento:", error);
        toast(error.message || "No se pudo renombrar el elemento.", true);
    }
}

function getRenameTarget(card, oldName) {
    const type = card.dataset.imageId
        ? "image"
        : card.dataset.modelo ? "model" : "brand";

    return {
        type,
        brand: card.dataset.marca || currentBrand,
        model: card.dataset.modelo || currentModel,
        imageId: card.dataset.imageId || null,
        oldName
    };
}

async function sendRename(target, newName) {
    try {
        return await API.renameAlbumItem(
            target.type, target.brand, target.model, target.imageId, newName
        );
    } catch (error) {
        if (!error.conflict) {
            throw error;
        }
        if (!API.hasPermission("album.delete")) {
            throw new Error("No tienes permiso para reemplazar un elemento existente.");
        }

        const overwrite = await showConfirmation(
            "SOBREESCRIBIR ELEMENTO",
            `Ya existe un elemento llamado "${newName}". ¿Deseas reemplazarlo?`
        );

        if (!overwrite) {
            return null;
        }

        return API.renameAlbumItem(
            target.type, target.brand, target.model, target.imageId, newName, true
        );
    }
}

function updateRenameHistory(target, newName) {
    albumHistory.forEach(entry => {
        if (target.type === "brand" && entry.brand === target.brand) {
            entry.brand = newName;
        }

        if (
            target.type === "model"
            && entry.brand === target.brand
            && entry.model === target.model
        ) {
            entry.model = newName;
        }
    });
}

//#endregion

//#region Navigation

function back() {
    if (historyPosition <= 0) {
        return;
    }

    historyPosition--;

    const state = albumHistory[historyPosition];

    currentBrand = state.brand;
    currentModel = state.model;

    if (state.brand === null) {
        renderBrands();
    }
    else if (state.model === null) {
        renderModels(state.brand, false);
    } else {
        renderImages(state.brand, state.model, false);
    }
}

function forward() {
    if (historyPosition >= albumHistory.length - 1) {
        return;
    }

    historyPosition++;

    const state = albumHistory[historyPosition];

    currentBrand = state.brand;
    currentModel = state.model;

    if (state.brand === null) {
        renderBrands();
    }
    else if (state.model === null) {
        renderModels(state.brand, false);
    } else {
        renderImages(state.brand, state.model, false);
    }
}

function backToBrands() {
    currentBrand = null;
    currentModel = null;
    albumHistory = [];
    historyPosition = -1;

    renderBrands();
}

function saveStateHistory(brand, model) {
    const state = {
        brand,
        model
    };

    albumHistory = albumHistory.slice(0, historyPosition + 1);

    albumHistory.push(state);
    historyPosition++;
}

function updateBreadcrumbs(brand = null, model = null) {
    updateSearchPlaceholder(brand, model);

    if (!indicator) return;

    if (!brand) {
        indicator.innerHTML = `<span class="breadcrumb-item active">Inicio</span>`;
        return;
    }

    if (!model) {
        indicator.innerHTML = `
            <a class="breadcrumb-item link" data-nav="home">Inicio</a>
            <span class="breadcrumb-separator">/</span>
            <span class="breadcrumb-item active">${capitalize(brand)}</span>
        `;
    } else {
        indicator.innerHTML = `
            <a class="breadcrumb-item link" data-nav="home">Inicio</a>
            <span class="breadcrumb-separator">/</span>
            <a class="breadcrumb-item link" data-nav="brand">${capitalize(brand)}</a>
            <span class="breadcrumb-separator">/</span>
            <span class="breadcrumb-item active">${capitalize(model)}</span>
        `;
    }

    const homeLink = indicator.querySelector('[data-nav="home"]');
    if (homeLink) {
        homeLink.addEventListener(
            "click",
            (e) => {
                e.preventDefault();
                renderBrands();
            },
            { signal: albumController?.signal }
        );
    }

    const brandLink = indicator.querySelector('[data-nav="brand"]');
    if (brandLink) {
        brandLink.addEventListener(
            "click",
            (e) => {
                e.preventDefault();
                renderModels(brand);
            },
            { signal: albumController?.signal }
        );
    }
}

//#endregion

//#region Modals

function openImageModal(type, options = {}) {
    imageModalContext = {
        type,
        brand: options.brand ?? currentBrand ?? null,
        model: options.model ?? currentModel ?? null
    };

    imageUploader.open({
        title: type === "cover" ? "PORTADA DE CARPETA" : "NUEVA FOTO",
        nameRequired: type === "photo",
        nameLabel: "Nombre de la imagen",
        namePlaceholder: "Frontal vehículo",
        saveLabel: type === "cover" ? "Usar portada" : "Guardar foto",
        allowUrl: true
    });
}

//#endregion

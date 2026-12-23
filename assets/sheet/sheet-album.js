let carIndex = null;
let coverIndex = {};
let selectedImage = null;
let pendingExtension = '';
let pendingImage = null;
let managementMode = null;

const modelImg = document.getElementById('vehicle-image');
const preview = document.getElementById('image-selection-preview');

function updateModelImageState() {
    
    const button = document.querySelector('.thumb-action');
    const text = document.getElementById('add-vehicle-image');

    if (!modelImg || !button || !text) {
        return;
    }

    const hasImage = Boolean(modelImg.getAttribute('src'));
    button.style.display = hasImage ? 'flex' : 'none';
    text.style.display = hasImage ? 'none' : 'block';
}

//#region Image Selection

function changeLogo(event) {
    const file = event.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = function(e) {
            modelImg.src = e.target.result;
            modelImg.dataset.imageId = '';
            updateModelImageState();
        };
        reader.readAsDataURL(file);
    }
}

function removeImage(event) {
    if (event) {
        event.stopPropagation();
    }

    if (!modelImg) {
        return;
    }

    modelImg.src = '';
    modelImg.dataset.imageId = '';
    updateModelImageState();
    markAsModified();
}

function closeCarsModal() {
    document.getElementById('vehicle-image-modal').classList.remove('visible');
}

// Abrir selector de archivo para subir a biblioteca
function openSelectorFile() {
    document.getElementById('library-file-input').click();
}

// Cargar el índice de vehículos.
async function loadCarIndex() {
    try {
        carIndex = await API.getIndexCars();
    } catch (err) {
        console.error(err);
        carIndex = {};
    }
    return carIndex;
}

// Cargar el índice de portadas de marcas y modelos.
async function loadCoverIndex() {
    try {
        coverIndex = await API.getIndexCovers();
    } catch (err) {
        console.error(err);
        coverIndex = {};
    }
    return coverIndex;
}

// Portada de una carpeta o imagen predeterminada si no tiene.
function getFolderImage(cover) {
    return cover || "/img/icons/folder.png";
}

// Abrir el modal y cargar el índice.
async function openVehicleImageModal() {
    const [data] = await Promise.all([loadCarIndex(), loadCoverIndex()]);
    const brandSelect = document.getElementById('library-brand-select');
    const modelSelect = document.getElementById('library-model-select');
    const thumbs = document.getElementById('image-thumbnail-list');

    // Reset
    setDataSelectorOptions(brandSelect, [], {
        placeholder: "Selecciona",
        title: "Seleccionar marca",
        searchPlaceholder: "Buscar marca..."
    });
    setDataSelectorOptions(modelSelect, [], {
        placeholder: "Selecciona",
        title: "Seleccionar modelo",
        searchPlaceholder: "Buscar modelo..."
    });
    setDataSelectorValue(brandSelect, "");
    setDataSelectorValue(modelSelect, "");
    modelSelect.disabled = true;
    syncDataSelector(modelSelect);
    thumbs.innerHTML = '';
    preview.innerHTML = '<span>imagen</span>';
    selectedImage = null;

    const brands = Object.keys(data);
    if (brands.length === 0) {
        thumbs.innerHTML = '<div class="modal-empty-msg">Añade fotos en el album para poder usar las imágenes</div>';
    } else {
        setDataSelectorOptions(
            brandSelect,
            brands.map(brand => ({
                    value: brand,
                    label: capitalize(brand),
                    image: getFolderImage(coverIndex[brand]?.portada)
                })),
            {
                valueKey: "value",
                labelKey: "label",
                imageKey: "image",
                placeholder: "Selecciona",
                title: "Seleccionar marca",
                searchPlaceholder: "Buscar marca..."
            }
        );
    }

    document.getElementById('vehicle-image-modal').classList.add('visible');
    changeTab('library', document.querySelector('.modal-tab'));
}

// Cambios de pestañas entre biblioteca, URL y gestionar
function changeTab(name, button) {
    
    // Reset tabs
    document.querySelectorAll('.modal-tab').forEach(tab =>
            tab.classList.remove('active')
        );

    document.querySelectorAll('.modal-tab-content').forEach(tab =>
            tab.classList.remove('active')
        );

    if (button) {
        button.classList.add('active');
    }

    const title = document.getElementById('modal-title');
    const cancelButton = document.getElementById('cancel-action-button');
    const secondaryButton = document.getElementById('local-upload-button');
    const primaryButton = document.getElementById('primary-action-button');

    // Biblioteca
    if (name === 'library') {
        document.getElementById('library-tab-content').classList.add('active');

        title.textContent = 'BIBLIOTECA DE VEHÍCULOS';
        cancelButton.style.display = 'inline-block';
        secondaryButton.style.display = 'inline-block';
        primaryButton.style.display = 'inline-block';
        cancelButton.textContent = 'Cancelar';
        secondaryButton.textContent = 'Añadir archivo local';
        primaryButton.textContent = 'Usar imagen';
        cancelButton.onclick = closeCarsModal;
        secondaryButton.onclick = openSelectorFile;
        primaryButton.onclick = confirmPhotoSelection;
        return;
    }

    // Url
    if (name === 'url') {
        document.getElementById('url-tab-content').classList.add('active');

        title.textContent ='IMAGEN DESDE URL';
        cancelButton.style.display ='inline-block';
        secondaryButton.style.display ='inline-block';
        primaryButton.style.display ='inline-block';
        cancelButton.textContent ='Cancelar';
        secondaryButton.textContent ='Añadir foto URL';
        primaryButton.textContent ='Usar imagen';
        cancelButton.onclick = closeCarsModal;
        secondaryButton.onclick = prepareUrlLibrary;
        primaryButton.onclick = useImageUrl;
        return;
    }

    // Gestion
    if (name === 'management') {
        document.getElementById('library-management-panel').classList.add('active');

        title.textContent = 'GUARDAR IMAGEN EN LA BIBLIOTECA';
        cancelButton.style.display = 'inline-block';
        secondaryButton.style.display = 'none';
        primaryButton.style.display = 'inline-block';
        cancelButton.textContent = 'Cancelar';
        primaryButton.textContent = 'Guardar en biblioteca';
        cancelButton.onclick = cancelLibraryManagement;
        primaryButton.onclick = saveImageToLibrary;
        return;
    }

}
// Previsualizacion de imagenes URL
function previewUrl() {
    const url = document.getElementById('image-url-input').value.trim();
    const urlPreview = document.getElementById('image-url-preview');

    if (!url) {
        urlPreview.innerHTML = '<span>Vista previa</span>';
        return;
    }

    if (!getImageExtensionFromUrl(url)) {
        urlPreview.innerHTML = '<span>La URL no tiene una extensión válida.</span>';
        return;
    }

    urlPreview.innerHTML = `<img src="${url}" alt="">`;
}

const urlImage = document.getElementById('image-url-input');
urlImage?.addEventListener('input', previewUrl);

// Uso de imagen URL en modelImg
function useImageUrl() {
    const url = document.getElementById('image-url-input').value.trim();

    if (!url) {
        toast('Introduce una URL', true);
        return;
    }

    if (!getImageExtensionFromUrl(url)) {
        toast('La URL no tiene una extensión válida.', true);
        return;
    }

    modelImg.src = url;
    modelImg.dataset.imageId = '';
    updateModelImageState();

    closeCarsModal();
    markAsModified();
}

// Preparar archivo para subir a biblioteca
function prepareLibraryFile(event) {
    const file = event.target.files[0];

    if (!file) return;

    pendingExtension = getImageExtensionFromName(file.name);
    if (!pendingExtension) {
        toast('El archivo debe tener una extensión válida (.jpg, .jpeg, .png, .webp o .gif).', true);
        event.target.value = '';
        return;
    }

    pendingImage = file;
    managementMode = 'file';

    showLibraryManagement();
}

// Preparar foto URL para subir a biblioteca
function prepareUrlLibrary() {
    const url = document.getElementById('image-url-input').value.trim();

    if (!url) {
        toast('Introduce una URL', true);
        return;
    }

    pendingExtension = getImageExtensionFromUrl(url);
    if (!pendingExtension) {
        toast('La URL no tiene una extensión válida.', true);
        return;
    }

    pendingImage = url;
    managementMode = 'url';

}

// Funcion para rellenar el <select> de modelos una vez seleccionas la marca
function onBrandChange() {
    const brand = document.getElementById('library-brand-select').value;
    const modelSelect = document.getElementById('library-model-select');
    const thumbs = document.getElementById('image-thumbnail-list');

    setDataSelectorOptions(modelSelect, [], {
        placeholder: "Selecciona",
        title: "Seleccionar modelo",
        searchPlaceholder: "Buscar modelo..."
    });
    setDataSelectorValue(modelSelect, "");
    thumbs.innerHTML = '';
    preview.innerHTML = '<span>imagen</span>';
    if (!brand || !carIndex[brand]) {
        modelSelect.disabled = true;
        syncDataSelector(modelSelect);
        return;
    }

    setDataSelectorOptions(
        modelSelect,
        Object.keys(carIndex[brand]).map(model => ({
                value: model,
                label: capitalize(model),
                image: getFolderImage(coverIndex[brand]?.modelos?.[model])
            })),
        {
            valueKey: "value",
            labelKey: "label",
            imageKey: "image",
            placeholder: "Selecciona",
            title: "Seleccionar modelo",
            searchPlaceholder: "Buscar modelo..."
        }
    );
    modelSelect.disabled = false;
    syncDataSelector(modelSelect);
}

// Mostrar las miniaturas del modelo seleccionado.
async function onModelChange() {
    await loadCarIndex();
    const brand = document.getElementById('library-brand-select').value;
    const model = document.getElementById('library-model-select').value;
    const thumbs = document.getElementById('image-thumbnail-list');

    thumbs.innerHTML = '';
    preview.innerHTML = '<span>imagen</span>';

    if (!brand || !model) return;

    const images = carIndex[brand][model] || [];
    if (images.length === 0) {
        thumbs.innerHTML = '<div class="modal-empty-msg">No se encuentran imágenes para este modelo.</div>';
        return;
    }

    images.forEach(image => {
        const item = document.createElement("div");
        item.className = "thumb-item";

        const thumb = document.createElement("img");
        thumb.className = "thumb";
        thumb.src = API.getImage(image.id);
        thumb.alt = image.nombre;
        thumb.onclick = () => selectImage(image);

        item.appendChild(thumb);
        if (API.hasPermission("album.delete")) {
            const deleteButton = document.createElement("button");
            deleteButton.className = "thumb-delete";

            const icon = document.createElement("img");
            icon.src = "../img/icons/delete.png";

            deleteButton.onclick = (e) => {
                e.stopPropagation();
                deleteLibraryImage(image);
            };

            deleteButton.appendChild(icon);
            item.appendChild(deleteButton);
        }
        thumbs.appendChild(item);
});
}

// Mostrar miniatura en grande tras seleccionarla
function selectImage(image) {
    selectedImage = image;

    preview.innerHTML = '';
    const img = document.createElement('img');
    img.src = API.getImage(image.id);
    preview.appendChild(img);
}

function confirmPhotoSelection() {
    if (!selectedImage)
        return;

    modelImg.dataset.imageId = selectedImage.id;
    modelImg.src = API.getImage(selectedImage.id);
    updateModelImageState();

    closeCarsModal();
    markAsModified();
}

//#endregion

//#region Library Management

// Mostrar la vista de gestión de biblioteca
function showLibraryManagement() {
    changeTab('management');
    document.getElementById('modal-title').textContent = 'GUARDAR IMAGEN EN LA BIBLIOTECA';

    loadManagementBrands();

    document.getElementById('management-image-name').value = '';

    const preview = document.getElementById('management-preview');

    if (managementMode === 'url') {
        preview.innerHTML = `<img src="${pendingImage}">`;
    }

    if (managementMode === 'file') {
        preview.innerHTML = `<img src="${URL.createObjectURL(pendingImage)}">`;
    }
}

// Cancelar la gestión de biblioteca y volver a la vista principal
function cancelLibraryManagement() {
    changeTab('library', document.querySelectorAll('.modal-tab')[0]);
}

// Cargar marcas en el select de gestión
function loadManagementBrands() {
    const select = document.getElementById('management-brand-select');
    const brands = Object.keys(carIndex).map(brand => ({
        value: brand,
        label: capitalize(brand)
    }));
    brands.push({
        value: '__NUEVA_MARCA__',
        label: '+ Nueva marca'
    });
    setDataSelectorOptions(select, brands, {
        valueKey: "value",
        labelKey: "label",
        placeholder: "Selecciona",
        title: "Seleccionar marca",
        searchPlaceholder: "Buscar marca..."
    });
    setDataSelectorValue(
        select,
        Object.keys(carIndex)[0] || '__NUEVA_MARCA__',
        true
    );
}

// Cambios en el select de marca en la gestión de biblioteca
function onManagementBrandChange() {
    const selectedBrand = document.getElementById('management-brand-select').value;
    const newBrandContainer = document.getElementById('new-brand-group');
    const modelSelect = document.getElementById('management-model-select');
    setDataSelectorOptions(modelSelect, [], {
        placeholder: "Selecciona",
        title: "Seleccionar modelo",
        searchPlaceholder: "Buscar modelo..."
    });
    setDataSelectorValue(modelSelect, "");

    if (selectedBrand === '__NUEVA_MARCA__') {
        newBrandContainer.style.display = 'block';
    } else {
    }

    const models = [
        ...Object.keys(carIndex[selectedBrand] || {}).map(model => ({
            value: model,
            label: capitalize(model)
        })),
        {
            value: '__NUEVO_MODELO__',
            label: '+ Nuevo modelo'
        }
    ];
    setDataSelectorOptions(modelSelect, models, {
        valueKey: "value",
        labelKey: "label",
        placeholder: "Selecciona",
        title: "Seleccionar modelo",
        searchPlaceholder: "Buscar modelo..."
    });
    setDataSelectorValue(modelSelect, models[0]?.value || "", true);
}

// Cambios en el select de modelo en la gestión de biblioteca
function onManagementModelChange() {
    const selectedModel = document.getElementById('management-model-select').value;

    document.getElementById('new-model-group').style.display =
        selectedModel === '__NUEVO_MODELO__' ? 'block' : 'none';
}

// Guardar imagen en biblioteca (ya sea desde URL o archivo)
async function saveImageToLibrary() {
    let brand = document.getElementById('management-brand-select').value;
    let model = document.getElementById('management-model-select').value;
    const name = document.getElementById('management-image-name').value.trim();

    // Nueva marca
    if (brand === '__NUEVA_MARCA__') {
        brand = document.getElementById('new-brand-input').value.trim();
    }

    // Nuevo modelo
    if (model === '__NUEVO_MODELO__') {
        model = document.getElementById('new-model-input').value.trim();
    }

    if (!brand || !model || !name) {
        toast('Completa todos los campos', true);
        return;
    }

    const finalName = name.replace(/\.[^.]+$/, '') + pendingExtension;

    try {

        const image = managementMode === 'file'
            ? {
                origen: 'base64',
                valor: await fileToBase64(pendingImage),
                extension: pendingExtension
            }
            : {
                origen: 'url',
                valor: pendingImage,
                extension: pendingExtension
            };

        try {
            await API.savePhoto(brand, model, finalName, image, false);
        } catch (error) {
            if (!error.conflict) {
                throw error;
            }

            const overwrite = await showConfirmation(
                'SOBREESCRIBIR IMAGEN',
                `La imagen "${finalName}" ya existe. ¿Deseas reemplazarla?`
            );

            if (!overwrite) {
                return;
            }

            await API.savePhoto(brand, model, finalName, image, true);
        }

        carIndex = null;
        toast('Imagen guardada correctamente');
        cancelLibraryManagement();

        // Recargar las miniaturas del modelo actual
        onModelChange()
    } catch (err) {
        console.error(err);
        toast(err.message || 'Error guardando imagen', true);
    }

}

async function deleteLibraryImage(image) {

    const confirm = await showConfirmation("Eliminar imagen", `¿Deseas eliminar la imagen "${image.nombre}"?`);

    if (!confirm)
        return;

    try {
        await API.eliminateImage(image.id);

        toast("Imagen eliminada correctamente.");

        // Si era la imagen seleccionada, limpiar preview
        if (
            selectedImage && selectedImage.id === image.id) {
            selectedImage = null;
            preview.src = "";
        }

        // Recargar las miniaturas del modelo actual
        onModelChange();

    } catch (error) {
        console.error(error);
        toast("No se pudo eliminar la imagen.", true);
    }

}

//#endregion

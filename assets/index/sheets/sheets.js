let rootSheets = null;
let controllerSheets = null;

function Sheets() {

    function mount(root) {
        rootSheets = root;
        controllerSheets = new AbortController();
        API.subscribe(
            "sheets",
            () => loadSheets(),
            controllerSheets.signal
        );

        const tracker = rootSheets.querySelector("#search-input");

        rootSheets.addEventListener(
            "click",
            manageClick,
            { signal: controllerSheets.signal }
        );

        tracker.addEventListener(
            "input",
            filterSheets,
            { signal: controllerSheets.signal }
        );

        // Poner eventos dropdowns
        
        loadSheets();
    }

    function unmount() {
        controllerSheets?.abort();

        controllerSheets = null;
        rootSheets = null;
    }

    return {
        mount,
        unmount
    };

}

function renderSheets(sheets) {
    const grid = rootSheets.querySelector("#grid");

    grid.innerHTML = "";

    if (!sheets || sheets.length === 0) {
        grid.innerHTML = `
            <div class="empty-state">
                No hay hojas creadas.
            </div>
        `;
        return;
    }

    sheets.forEach(sheet => {
        const { client: clientName, plate: plateText, brand: brandName, model: modelName, date: repairDate } = getSheetNameParts(sheet);
        const card = document.createElement("div");
        card.className = "card";
        card.dataset.sheetUuid = sheet.uuid;

        card.innerHTML = `
            <div class="card-image">
                <img src="" alt="Imagen del vehículo" class="card-image-thumbnail">
                ${API.hasPermission("sheet.pdf") ? `<button
                    class="card-image-zoom"
                    type="button"
                    data-action="preview-pdf"
                    aria-label="Ver PDF de ${clientName}"
                >
                    <span class="icon-frame">
                        <img src="img/icons/zoom.png" alt="" class="icon">
                    </span>
                </button>` : ""}
            </div>

            <div class="card-info">
                <div class="card-name">${getSheetTitle(sheet)}</div>
                <div class="card-meta-grid">
                    <div class="card-meta">Matrícula: ${plateText}</div>
                    <div class="card-meta">Fecha: ${repairDate}</div>
                    <div class="card-meta">Marca: ${brandName}</div>
                    <div class="card-meta">Modelo: ${modelName}</div>
                </div>
                <div class="presence-avatars"></div>

                <div class="card-actions">
                    <button class="sheet-button" type="button" data-open-sheet="${sheet.uuid}">Abrir</button>
                    ${API.hasPermission("sheet.delete") ? `<button class="sheet-button delete" type="button" data-eliminate-sheet="${sheet.uuid}">Eliminar</button>` : ""}
                    <div class="dropdown-menu-container">
                        <button class="btn-options" type="button">
                            <img src="img/icons/options.png" alt="Options" class="icon">
                        </button>
                        <div class="dropdown-menu">
                            <span class="dropdown-title">Mas opciones</span>
                            <button class="dropdown-item" data-action="edit">
                                <span>Cambiar datos</span>
                            </button>
                            ${API.hasPermission("sheet.pdf") ? `
                            <button class="dropdown-item" data-action="share-pdf">
                                <span>Compartir PDF</span>
                            </button>
                            <button class="dropdown-item" data-action="preview-pdf">
                                <span>Ver PDF</span>
                            </button>
                            <button class="dropdown-item" data-action="print-pdf">
                                <span>Imprimir PDF</span>
                            </button>
                            ` : ""}
                        </div>
                    </div>
                </div>
            </div>
        `;

        const image = card.querySelector(".card-image-thumbnail");

        if (sheet.imageId) {
            image.src = API.getImage(sheet.imageId);
        }

        image.addEventListener("error", () => {
            image.onerror = null;
            image.src = "img/icons/camara.png";
        });

        grid.appendChild(card);
        renderPresenceAvatars(card.querySelector(".presence-avatars"), sheet.presence);
    });
}
let rootHome = null;
let controllerHome = null;
let sheets = [];
let client = null;
let brand = null;
let plate = null;
let model = null;
let mileage = null;
let mileageUnit = null;
let date = null;
let sheetClients = [];
let sheetBrands = [];
let sheetModels = [];

//#region Lifecycle

function Home() {

    function mount(root) {
        rootHome = root;
        controllerHome = new AbortController();
        API.subscribe(
            "sheets",
            () => loadSheets(),
            controllerHome.signal
        );

        client = rootHome.querySelector("#client-select");
        brand = rootHome.querySelector("#brand-select");
        plate = rootHome.querySelector("#license-plate-input");
        model = rootHome.querySelector("#model-select");
        mileage = rootHome.querySelector("#mileage-input");
        mileageUnit = rootHome.querySelector("#mileage-unit-select");
        date = rootHome.querySelector("#repair-date-input");

        if (!date.value) {
            setTodayDate();
        }

        const tracker = root.querySelector("#search-input");
        const reloadBtn = root.querySelector("#reload-sheets-button");
        const openModalBtn = root.querySelector("#open-sheet-modal-button");
        const createSheetBtn = root.querySelector("#create-sheet-button");
        const sheetsSectionHeader = root.querySelector("#sheets"); 
        const statisticsSectionHeader = root.querySelector("#summary"); 
        
        rootHome.addEventListener(
            "click",
            manageClick,
            { signal: controllerHome.signal }
        );

        tracker.addEventListener(
            "input",
            filterSheets,
            { signal: controllerHome.signal }
        );

        reloadBtn.addEventListener(
            "click",
            reloadSheets,
            { signal: controllerHome.signal }
        );

        openModalBtn.addEventListener(
            "click",
            openNewSheetModal,
            { signal: controllerHome.signal }
        );

        createSheetBtn.addEventListener(
            "click",
            createSheet,
            { signal: controllerHome.signal }
        );

        brand.addEventListener(
            "change",
            event => updateHomeModelOptions(event.currentTarget.value),
            { signal: controllerHome.signal }
        );

        sheetsSectionHeader.addEventListener(
            "click",
            () => changeView("sheets"),
            { signal: controllerHome.signal }
        );

        if (API.hasPermission("view.statistics")) {
            statisticsSectionHeader.addEventListener(
                "click",
                () => changeView("statistics"),
                { signal: controllerHome.signal }
            );
        } else {
            statisticsSectionHeader.nextElementSibling?.remove();
            statisticsSectionHeader.remove();
        }

        loadSheetOptions();
        loadSheets();
    }


    function unmount() {
        controllerHome?.abort();

        controllerHome = null;
        rootHome = null;
    }

    return {
        mount,
        unmount
    };

}

function findSheetByUuid(uuid) {
    return sheets.find(sheet => sheet.uuid === uuid);
}

function getCardSheet(element) {
    const card = element.closest("[data-sheet-uuid]");
    return card ? findSheetByUuid(card.dataset.sheetUuid) : null;
}

function manageClick(e) {
    const edit = e.target.closest('[data-action="edit"]');
    if (edit) {
        const card = edit.closest("[data-sheet-uuid]");
        if (card) {
            SheetMetadata.open(card.dataset.sheetUuid, loadSheets);
        }
        return;
    }

    const sharePdfAction = e.target.closest('[data-action="share-pdf"]');
    if (sharePdfAction) {
        const sheet = getCardSheet(sharePdfAction);
        if (!API.hasPermission("sheet.pdf")) {
            toast("No tienes permiso para compartir este PDF.", true);
        } else if (sheet) {
            sharePdf(sheet);
        }
        return;
    }

    const previewPdf = e.target.closest('[data-action="preview-pdf"]');
    if (previewPdf) {
        const sheet = getCardSheet(previewPdf);
        if (!API.hasPermission("sheet.pdf")) {
            toast("No tienes permiso para ver este PDF.", true);
        } else if (sheet) {
            PDFViewer.open(sheet, previewPdf);
        }
        return;
    }

    const printPdf = e.target.closest('[data-action="print-pdf"]');
    if (printPdf) {
        const sheet = getCardSheet(printPdf);
        if (sheet) {
            PDFViewer.print(sheet);
        }
        return;
    }

    const open = e.target.closest("[data-open-sheet]");

    if (open) {
        openSheet(open.dataset.openSheet);
        return;
    }

    const eliminate = e.target.closest("[data-eliminate-sheet]");

    if (eliminate) {
        eliminateSheet(eliminate.dataset.eliminateSheet);
    }
}

//#endregion

//#region Modal

async function loadSheetOptions() {
    const root = rootHome;

    try {
        const [clientsResponse, brandsResponse, modelsResponse] = await Promise.all([
            API.getDatabaseRecords("clients"),
            API.getDatabaseRecords("brands"),
            API.getDatabaseRecords("models")
        ]);
        if (rootHome !== root) {
            return;
        }

        sheetClients = clientsResponse.records;
        sheetBrands = brandsResponse.records;
        sheetModels = modelsResponse.records;
        setSheetSelectOptions(client, sheetClients, "uuid", "name", "cliente");
        setSheetSelectOptions(brand, sheetBrands, "uuid", "name", "marca");
    } catch (error) {
        if (rootHome !== root) {
            return;
        }
        console.error("Error cargando opciones de la hoja:", error);
        toast("No se pudieron cargar clientes, marcas y modelos.", true);
    }
}

function updateHomeModelOptions(brandUuid) {
    setSheetModelOptions(model, sheetModels, brandUuid);
}

function setTodayDate() {
    const today = new Date();
    date.value = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, "0"),
        String(today.getDate()).padStart(2, "0")
    ].join("-");
}

function resetNewSheetForm() {
    setDataSelectorValue(client, "");
    setDataSelectorValue(brand, "");
    updateHomeModelOptions("");
    plate.value = "";
    mileage.value = "";
    mileageUnit.value = "km";
    setTodayDate();
}

function openNewSheetModal() {
    resetNewSheetForm();
    openModal("new-sheet");
}

//#endregion

//#region Sheets

async function createSheet() {
    const clientUuid = client.value;
    const clientValue = client.selectedOptions[0]?.textContent.trim() || "";
    const modelUuid = model.value;
    const modelValue = model.selectedOptions[0]?.textContent.trim() || "";
    const plateValue = plate.value.trim();
    const mileageValue = mileage.value.trim();
    const mileageNumber = mileageValue ? Number(mileageValue) : null;
    const mileageUnitValue = mileageUnit.value;
    const dateValue = date.value.trim();

    if (!clientUuid || !modelUuid || !plateValue || !dateValue) {
        toast("Completa todos los campos.", true);
        return;
    }
    if (mileageNumber !== null
        && (!Number.isSafeInteger(mileageNumber) || mileageNumber < 0)) {
        toast("El kilometraje no es válido.", true);
        return;
    }

    const title = getSheetTitle({
        client_name: clientValue,
        brand_name: brand.selectedOptions[0]?.textContent.trim() || "",
        model_name: modelValue,
        date: dateValue
    });

    try {
        openSpinner();
        const resp = await API.createSheet({
            clientUuid,
            modelUuid,
            client: clientValue,
            model: modelValue,
            plate: plateValue,
            mileage: mileageNumber,
            mileageUnit: mileageUnitValue,
            date: dateValue
        });
        toast(`Hoja "${title}" creada.`);

        closeModal("new-sheet");
        await loadSheets();
        openSheet(resp.uuid);
    } catch (error) {
        console.error("Error creando hoja:", error);
        toast(`No se pudo crear la hoja "${title}".`, true);
    }
    finally {
        closeSpinner();
    }
}

async function openSheet(uuid) {
    try {
        const data = await API.loadSheet(uuid);
        window.open(data.url, "_blank");
    } catch (error) {
        console.error("Error abriendo hoja:", error);
        toast("No se pudo abrir la hoja.", true);
    }
}

async function eliminateSheet(uuid) {
    const confirm = await showConfirmation(`Eliminar hoja`, `¿Seguro que quieres eliminar la hoja de reparación?`);

    if (!confirm)
        return;

    try {
        await API.eliminateSheet(uuid);
        await loadSheets();
        toast(`Hoja borrada correctamente`);
    } catch (error) {
        console.error("Error eliminando hoja:", error);
        toast(`No se pudo borrar la hoja`, true);
    }
}

async function loadSheets() {
    try {
        const data = await API.listSheets();
        sheets = data.hojas;

        if (rootHome) {
            reloadStatistics(data.estadisticas);
        }

        if (rootHome || rootSheets) {
            filterSheets();
        }
    } catch (error) {
        console.error("Error cargando hojas:", error);

        const root = rootHome || rootSheets;
        const list = root?.querySelector("#sheet-list");
            
        if (list) {
            list.innerHTML = `
                <div class="empty-state">
                    No se pudieron cargar las hojas.
                </div>
            `;
        }
    }
}

function reloadStatistics(statistics) {
    const total = rootHome.querySelector("#stat-total");
    const month = rootHome.querySelector("#stat-month");
    const lastSheet = rootHome.querySelector("#stat-latest");

    if (!total || !month || !lastSheet) {
        return;
    }

    total.textContent = statistics.total;
    month.textContent = statistics.modificadasEsteMes;

    if (statistics.ultimaModificacion) {
        const date = new Date(statistics.ultimaModificacion);
        lastSheet.textContent = date.toLocaleDateString(
            "es-ES",
            {
                day: "2-digit",
                month: "2-digit",
                year: "numeric"
            }
        );
    } else {
        lastSheet.textContent = "—";
    }
}

function renderSheetsHome(sheets) {
    const list = rootHome.querySelector("#sheet-list");

    list.innerHTML = "";

    if (!sheets || sheets.length === 0) {
        list.innerHTML = `
            <div class="empty-state">
                No hay hojas creadas.
            </div>
        `;
        return;
    }

    sheets.forEach(sheet => {
        const { client: clientName, plate: plateText, brand: brandName, model: modelName, date: repairDate } = getSheetNameParts(sheet);

        const item = document.createElement("div");
        item.className = "sheet-item";
        item.dataset.sheetUuid = sheet.uuid;

        item.innerHTML = `
            <div class="sheet-image">
                <img src="" alt="" class="sheet-image-content">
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

            <div class="sheet-content">
                <div class="sheet-info">
                    <div class="sheet-name">${getSheetTitle(sheet)}</div>
                    <div class="sheet-details">
                        <div class="sheet-meta-col">
                            <div class="sheet-meta">Matrícula: ${plateText}</div>
                            <div class="sheet-meta">Fecha: ${repairDate}</div>
                        </div>
                        <div class="sheet-meta-col">
                            <div class="sheet-meta">Marca: ${brandName}</div>
                            <div class="sheet-meta">Modelo: ${modelName}</div>
                        </div>
                    </div>
                </div>

                <div class="presence-avatars"></div>

                <div class="sheet-actions">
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

        const image = item.querySelector(".sheet-image-content");
        image.alt = "Imagen del vehículo";

        if (sheet.imageId) {
            image.src = API.getImage(sheet.imageId);
        }

        image.addEventListener("error", () => {
            image.onerror = null;
            image.src = "img/icons/camara.png";
        });

        list.appendChild(item);
        renderPresenceAvatars(item.querySelector(".presence-avatars"), sheet.presence);
    });
}

function filterSheets() {
    const root = rootHome || rootSheets;
    const tracker = root?.querySelector("#search-input");
    const query = tracker.value.toLowerCase().trim();

    const filteredSheets = sheets.filter(sheet =>
        Object.values(getSheetNameParts(sheet)).join(" ").toLowerCase().includes(query)
    );

    if (rootHome) {
        renderSheetsHome(filteredSheets);
    }

    if (rootSheets) {
        renderSheets(filteredSheets);
    }
}

async function reloadSheets() {
    await loadSheets();
    toast('Lista actualizada');
}

//#endregion

function formatDate(date) {
    if (!date)
        return "—";

    const dateObject = new Date(date);
    return dateObject.toLocaleString(
        "es-ES",
        {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        }
    );
}

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
});
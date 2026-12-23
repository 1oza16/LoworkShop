let sheetMetadataModels = [];
let sheetMetadataSavedCallback = null;

function getSheetMetadataModal() {
    let modal = document.getElementById("overlay-sheet-metadata");
    if (modal) {
        return modal;
    }

    document.body.insertAdjacentHTML("beforeend", `
        <div class="modal-overlay" id="overlay-sheet-metadata">
            <div class="modal-box">
                <div class="modal-header">
                    <div class="icon-frame">
                        <img src="img/favicon.ico" alt="isologo" width="30px">
                    </div>
                    <h3>CAMBIAR DATOS DE LA HOJA</h3>
                    <button class="modal-close" type="button" aria-label="Cerrar">
                        <img src="img/icons/cancel-white.png" alt="">
                    </button>
                </div>
                <div class="modal-body">
                    <form id="sheet-metadata-form">
                        <div class="form-group">
                            <label class="form-label" for="edit-sheet-client">Cliente</label>
                            <select class="form-input" id="edit-sheet-client" required></select>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="edit-sheet-brand">Marca</label>
                            <select class="form-input" id="edit-sheet-brand" required></select>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="edit-sheet-model">Modelo</label>
                            <select class="form-input" id="edit-sheet-model" required></select>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="edit-sheet-plate">Matrícula</label>
                            <input class="form-input" id="edit-sheet-plate" type="text" required>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="edit-sheet-mileage">Kilometraje</label>
                            <input class="form-input" id="edit-sheet-mileage" type="number" min="0" step="1">
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="edit-sheet-date">Fecha</label>
                            <input class="form-input" id="edit-sheet-date" type="date" required>
                        </div>
                        <div class="modal-footer">
                            <button class="btn-cancel" type="button">Cancelar</button>
                            <button class="btn-primary" type="submit">Guardar cambios</button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    `);

    modal = document.getElementById("overlay-sheet-metadata");
    modal.querySelector("#edit-sheet-brand").addEventListener(
        "change",
        event => updateSheetMetadataModelOptions(
            event.currentTarget.value,
            "",
            event.currentTarget.form
        )
    );
    modal.querySelector("form").addEventListener(
        "submit",
        saveSheetMetadata
    );
    return modal;
}

async function openSheetMetadata(sheetUuid, onSaved) {
    try {
        const [clientsResponse, brandsResponse, modelsResponse, sheetsResponse] =
            await Promise.all([
                API.getDatabaseRecords("clients"),
                API.getDatabaseRecords("brands"),
                API.getDatabaseRecords("models"),
                API.getDatabaseRecords("sheets")
            ]);
        const sheetRecord = sheetsResponse.records.find(
            record => record.uuid === sheetUuid
        );
        if (!sheetRecord) {
            throw new Error("No se encontraron los datos de esta ficha.");
        }

        sheetMetadataModels = modelsResponse.records;
        sheetMetadataSavedCallback = onSaved;
        const modal = getSheetMetadataModal();
        const form = modal.querySelector("form");
        form.dataset.uuid = sheetRecord.uuid;

        openModal("sheet-metadata");
        setSheetSelectOptions(
            modal.querySelector("#edit-sheet-client"),
            clientsResponse.records,
            "uuid",
            "name",
            "cliente"
        );
        setSheetSelectOptions(
            modal.querySelector("#edit-sheet-brand"),
            brandsResponse.records,
            "uuid",
            "name",
            "marca"
        );
        setDataSelectorValue(
            modal.querySelector("#edit-sheet-client"),
            sheetRecord.client_uuid
        );
        const selectedModel = sheetMetadataModels.find(
            record => record.uuid === sheetRecord.model_uuid
        );
        const selectedBrand = selectedModel?.brand_uuid || "";
        setDataSelectorValue(
            modal.querySelector("#edit-sheet-brand"),
            selectedBrand
        );
        updateSheetMetadataModelOptions(
            selectedBrand,
            sheetRecord.model_uuid,
            form
        );
        modal.querySelector("#edit-sheet-plate").value = sheetRecord.plate || "";
        modal.querySelector("#edit-sheet-mileage").value = sheetRecord.mileage ?? "";
        modal.querySelector("#edit-sheet-date").value = sheetRecord.date || "";
    } catch (error) {
        console.error("Error cargando datos de la ficha:", error);
        toast(error.message || "No se pudieron cargar los datos de la ficha.", true);
    }
}

function updateSheetMetadataModelOptions(
    brandUuid,
    selectedModelUuid = "",
    form
) {
    setSheetModelOptions(
        form.querySelector("#edit-sheet-model"),
        sheetMetadataModels,
        brandUuid,
        selectedModelUuid
    );
}

async function saveSheetMetadata(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('[type="submit"]');
    const headerData = {
        clienteUuid: form.querySelector("#edit-sheet-client").value,
        modeloUuid: form.querySelector("#edit-sheet-model").value,
        matricula: form.querySelector("#edit-sheet-plate").value.trim(),
        kilometraje: form.querySelector("#edit-sheet-mileage").value,
        fecha: form.querySelector("#edit-sheet-date").value
    };

    if (!form.reportValidity()) {
        return;
    }

    submitButton.disabled = true;
    try {
        await API.updateSheetMetadata(form.dataset.uuid, headerData);

        closeModal("sheet-metadata");
        await sheetMetadataSavedCallback?.();
        sheetMetadataSavedCallback = null;
        toast("Datos de la hoja actualizados");
    } catch (error) {
        console.error("Error actualizando datos de la hoja:", error);
        toast(error.message || "No se pudieron actualizar los datos.", true);
    } finally {
        submitButton.disabled = false;
    }
}

window.SheetMetadata = {
    open: openSheetMetadata
};

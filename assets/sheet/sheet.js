// Funcionalidad mano de obra (ocultar y desocultar)
function setLaborVisible(visible) {
    document.getElementById('labor-section').style.display = visible ? 'block' : 'none';
    document.querySelector('.toggle-labor-button').textContent = visible
        ? 'Ocultar mano de obra'
        : 'Mostrar mano de obra';
}

function toggleLabor() {
    const isHidden = document.getElementById('labor-section').style.display === 'none';
    setLaborVisible(isHidden);
    markAsModified();
}

// Auto-guardar cada cambio
function setupAutoSave() {
    // IDs que necesitan ser únicos para cada input
    document.querySelectorAll('input').forEach((input, index) => {
        if(!input.id) input.id = 'input_' + index;

        input.addEventListener('input', function() {
            localStorage.setItem('taller_' + this.id, this.value);
        });
    });

    // Guardar áreas editables
    document.querySelectorAll('[contenteditable="true"]').forEach(editable => {
        editable.addEventListener('input', function() {
            localStorage.setItem('taller_' + this.id, this.innerHTML);
        });
    });
}

async function loadSheetHeaderOptions() {
    const client = document.getElementById("sheet-client");
    const brand = document.getElementById("sheet-brand");
    const model = document.getElementById("sheet-model");
    const uuid = document.querySelector('meta[name="ficha-uuid"]')?.content;
    const currentNames = {
        client: client.options[0]?.textContent.trim(),
        brand: brand.options[0]?.textContent.trim(),
        model: model.options[0]?.textContent.trim()
    };

    try {
        const [clientsResponse, brandsResponse, modelsResponse, sheetsResponse] =
            await Promise.all([
                API.getDatabaseRecords("clients"),
                API.getDatabaseRecords("brands"),
                API.getDatabaseRecords("models"),
                uuid ? API.getDatabaseRecords("sheets") : Promise.resolve(null)
            ]);
        const sheetRecord = sheetsResponse?.records.find(record => record.uuid === uuid);
        const selectedModel = modelsResponse.records.find(
            record => record.uuid === sheetRecord?.model_uuid
        );
        const clientUuid = sheetRecord?.client_uuid || clientsResponse.records.find(
            record => record.name === currentNames.client
        )?.uuid;
        const modelUuid = selectedModel?.uuid || modelsResponse.records.find(
            record => record.name === currentNames.model
        )?.uuid;
        const brandUuid = selectedModel?.brand_uuid || brandsResponse.records.find(
            record => record.name === currentNames.brand
        )?.uuid || modelsResponse.records.find(
            record => record.uuid === modelUuid
        )?.brand_uuid;

        setSheetOptions(client, clientsResponse.records, "uuid", "name");
        setSheetOptions(brand, brandsResponse.records, "uuid", "name");
        setDataSelectorOptions(
            document.getElementById("mileage-unit-select"),
            [
                { value: "km", label: "km" },
                { value: "millas", label: "millas" }
            ],
            {
                valueKey: "value",
                labelKey: "label",
                placeholder: "Seleccionar unidad",
                title: "Seleccionar unidad",
                searchPlaceholder: "Buscar unidad..."
            }
        );
        setDataSelectorValue(client, clientUuid || "");
        setDataSelectorValue(brand, brandUuid || "");
        updateSheetModels(modelsResponse.records, brand.value, modelUuid);

        brand.onchange = () => {
            updateSheetModels(modelsResponse.records, brand.value);
        };
        document.dispatchEvent(new Event("sheet-header-loaded"));
    } catch (error) {
        console.error("Error cargando datos de cabecera:", error);
        toast("No se pudieron cargar los clientes y vehículos.", true);
    }
}

function setSheetOptions(select, records, valueKey, labelKey) {
    setDataSelectorOptions(select, [...records].sort(
        (first, second) =>
            String(first[labelKey]).localeCompare(
                String(second[labelKey]),
                "es",
                { sensitivity: "base" }
            )
    ), {
        valueKey,
        labelKey,
        placeholder: "Seleccionar",
        title: "Seleccionar dato",
        searchPlaceholder: "Buscar..."
    });
}

function updateSheetModels(models, brandUuid, selectedModelUuid = "") {
    const model = document.getElementById("sheet-model");
    const options = models.filter(record => record.brand_uuid === brandUuid);
    setSheetOptions(model, options, "uuid", "name");
    model.disabled = !brandUuid;
    setDataSelectorValue(model, selectedModelUuid);
}

// Limpiar hoja
async function clearForm() {
    if (!API.hasPermission("sheet.clear")) {
        return;
    }

    if(await showConfirmation('Limpiar formulario', '¿Seguro que quieres borrar todos los datos del formulario?')) {
        // Limpiar localStorage
        Object.keys(localStorage).forEach(key => {
            if(key.startsWith('taller_')) {
                localStorage.removeItem(key);
            }
        });
        location.reload();
    }
}

function printSheet() {
    if (API.hasPermission("sheet.pdf")) {
        window.print();
    }
}

// Inicializar
window.addEventListener('DOMContentLoaded', async function() {
    try {
        const session = await API.getSession();
        if (!session.authenticated) {
            window.location.replace("/login.html");
            return;
        }
        API.setPermissions(session.user.permissions);
        const canUsePdfActions = API.hasPermission("sheet.pdf");
        document.body.dataset.canPrint = String(canUsePdfActions);

        document.querySelector(
            '.form-actions button[onclick*="clearForm"]'
        )?.setAttribute("data-permission", "sheet.clear");
        const printButton = document.querySelector(
            '.form-actions button[onclick*="window.print"], ' +
            '.form-actions button[onclick*="printSheet"]'
        );
        if (printButton) {
            printButton.setAttribute("data-permission", "sheet.pdf");
            printButton.setAttribute("onclick", "printSheet()");
        }
        document.querySelectorAll(
            '[data-permission="sheet.pdf"], [data-permission="sheet.clear"]'
        ).forEach(
            control => {
                const permission = control.dataset.permission;
                control.hidden = !API.hasPermission(permission);
            }
        );
        document.addEventListener("keydown", event => {
            if (
                !canUsePdfActions
                && (event.ctrlKey || event.metaKey)
                && event.key.toLowerCase() === "p"
            ) {
                event.preventDefault();
            }
        });
    } catch (error) {
        console.error("Error cargando permisos de la sesión:", error);
        toast("No se pudieron cargar los permisos de la sesión.", true);
        return;
    }

    setupAutoSave();
    loadSheetHeaderOptions();

    const sheetUuid = document.querySelector('meta[name="ficha-uuid"]')?.content;
    if (sheetUuid) {
        startSheetCollaboration(sheetUuid);
    }
});
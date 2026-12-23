let rootDatabase = null;
let controllerDatabase = null;
let databaseTables = [];
let tableData = null;
let currentTable = null;
let visibleRecords = [];
let databaseHistory = [{ table: null }];
let databaseHistoryPosition = 0;
let databaseRequestId = 0;
let indicatorDatabase = null;

// Traduccion de los nombres en inglés
const databaseLabels = {
    tables: {
        clients: "Clientes",
        brands: "Marcas",
        models: "Modelos",
        sheets: "Fichas",
        users: "Usuarios"
    },
    columns: {
        uuid: "UUID",
        name: "Nombre",
        dni: "DNI",
        phone: "Teléfono",
        brand_uuid: "Marca",
        brand_name: "Marca",
        client_uuid: "Cliente",
        client_name: "Cliente",
        model_uuid: "Modelo",
        model_name: "Modelo",
        mileage: "Kilometraje",
        date: "Fecha",
        plate: "Matrícula",
        total: "Total",
        user_type: "Tipo de usuario",
        password: "Contraseña",
        email: "Correo electrónico",
        user_status: "Estado"
    }
};

const recordDisplayColumns = {
    models: { brand_uuid: "brand_name" },
    sheets: {
        client_uuid: "client_name",
        model_uuid: "model_name"
    }
};

const recordHiddenColumns = {
    sheets: []
};

const recordTableHiddenColumns = {
    users: ["password"]
};

const recordSelectFields = {
    users: {
        user_type: [
            { value: "jefe", label: "Jefe" },
            { value: "trabajador", label: "Trabajador" }
        ],
        user_status: [
            { value: "true", label: "Activado" },
            { value: "false", label: "Desactivado" }
        ]
    }
};

const recordRelationFields = {
    models: {
        brand_uuid: {
            table: "brands",
            valueKey: "uuid",
            textKey: "name",
            label: "Marca"
        }
    }
};

function getDatabaseLabel(group, key) {
    return databaseLabels[group][key] ?? key;
}

let relationRecordsCache = {};

//#region Lifecycle

function Database() {

    function mount(root) {
        rootDatabase = root;
        controllerDatabase = new AbortController();
        indicatorDatabase = root.querySelector(".indicator");

        root.querySelector("#back").addEventListener(
            "click",
            () => navigateDatabase(-1),
            { signal: controllerDatabase.signal }
        );

        root.querySelector("#forward").addEventListener(
            "click",
            () => navigateDatabase(1),
            { signal: controllerDatabase.signal }
        );

        root.querySelector("#home").addEventListener(
            "click",
            () => openDatabaseHome(true),
            { signal: controllerDatabase.signal }
        );

        root.querySelector("#new-item").addEventListener(
            "click",
            () => openRecordModal("create"),
            { signal: controllerDatabase.signal }
        );

        root.querySelector("#search-input").addEventListener(
            "input",
            filterDatabase,
            { signal: controllerDatabase.signal }
        );

        root.querySelector("#database-record-form").addEventListener(
            "submit",
            saveDatabaseRecord,
            { signal: controllerDatabase.signal }
        );

        root.addEventListener(
            "click",
            manageDatabaseClick,
            { signal: controllerDatabase.signal }
        );
        
        window.addEventListener(
            "mouseup",
            manageDatabaseMouseButton,
            { signal: controllerDatabase.signal }
        );

        API.subscribe(
            "database",
            () => {
                if (currentTable) {
                    refreshDatabaseTable(true);
                } else {
                    loadDatabaseTables();
                }
            },
            controllerDatabase.signal
        );

        root.querySelector("#grid").innerHTML = `
            <div class="empty-state">Cargando tablas...</div>
        `;
        loadDatabaseTables();
    }

    function unmount() {
        controllerDatabase?.abort();
        databaseRequestId++;
        controllerDatabase = null;
        rootDatabase = null;
        tableData = null;
        currentTable = null;
        visibleRecords = [];
        relationRecordsCache = {};
        databaseHistory = [{ table: null }];
        databaseHistoryPosition = 0;
        indicatorDatabase = null;
    }

    return {
        mount,
        unmount
    };
}

//#endregion

//#region Data and Rendering

async function loadDatabaseTables() {
    const root = rootDatabase;
    const requestId = databaseRequestId;

    try {
        const response = await API.getDatabaseTables();
        if (rootDatabase !== root) {
            return;
        }
        databaseTables = response.tables;

        if (requestId === databaseRequestId && !currentTable) {
            renderDatabaseTables();
        }
    } catch (error) {
        if (rootDatabase !== root || requestId !== databaseRequestId) {
            return;
        }
        console.error("Error cargando las tablas:", error);
        showDatabaseError("No se pudieron cargar las tablas.", "tables");
    }
}

async function loadDatabaseRecords(
    table,
    requestId = ++databaseRequestId,
    preserveSearch = false
) {
    currentTable = table;
    tableData = null;
    visibleRecords = [];
    updateDatabaseNavigation();
    updateDatabaseHeader();
    updateCreateRecordButton();
    rootDatabase.querySelector("#grid").innerHTML = `
        <div class="empty-state">Cargando registros...</div>
    `;

    try {
        const response = await API.getDatabaseRecords(table);
        if (!rootDatabase || requestId !== databaseRequestId) {
            return;
        }

        tableData = response;
        if (!preserveSearch) {
            rootDatabase.querySelector("#search-input").value = "";
        }
        rootDatabase.querySelector("#search-input").placeholder = `Buscar en ${getDatabaseLabel("tables", table)}...`;
        renderDatabaseRecords();
    } catch (error) {
        if (!rootDatabase || requestId !== databaseRequestId) {
            return;
        }

        console.error(`Error cargando la tabla ${table}:`, error);
        showDatabaseError(
            `No se pudo cargar la tabla ${table}.`,
            "records"
        );
    }
}

function renderDatabaseTables() {
    updateDatabaseNavigation();
    updateDatabaseHeader();
    updateCreateRecordButton();
    rootDatabase.querySelector("#search-input").placeholder = "Buscar por nombre de tabla...";

    const query = rootDatabase.querySelector("#search-input").value.toLowerCase().trim();
    const tables = databaseTables.filter(table =>
        table.name.toLowerCase().includes(query)
    );
    const grid = rootDatabase.querySelector("#grid");
    grid.innerHTML = "";

    if (tables.length === 0) {
        grid.innerHTML = `
            <div class="empty-state">
                No hay tablas que coincidan con la búsqueda.
            </div>
        `;
        return;
    }

    tables.forEach(table => {
        const card = document.createElement("button");
        card.className = "database-table-card";
        card.type = "button";
        card.dataset.table = table.name;
        card.innerHTML = `
            <span class="database-table-name"></span>
            <span class="database-table-count"></span>
        `;
        card.querySelector(".database-table-name").textContent = getDatabaseLabel("tables", table.name);
        card.querySelector(".database-table-count").textContent =
            `${table.count} ${table.count === 1 ? "registro" : "registros"}`;
        grid.appendChild(card);
    });
}

function renderDatabaseRecords() {
    if (!tableData) {
        return;
    }

    const query = rootDatabase.querySelector("#search-input").value.toLowerCase().trim();
    visibleRecords = tableData.records.filter(record =>
        Object.entries(record).some(([columnName, value]) =>
            columnName !== "profile_photo" && [
                String(value ?? ""),
                value == null
                    ? ""
                    : getDatabaseDisplayValue(currentTable, columnName, value)
            ].some(displayValue =>
                displayValue.toLowerCase().includes(query)
            )
        )
    );

    const grid = rootDatabase.querySelector("#grid");
    grid.innerHTML = "";

    if (visibleRecords.length === 0) {
        grid.innerHTML = `
            <div class="empty-state">
                No hay registros que coincidan con la búsqueda.
            </div>
        `;
        return;
    }

    const primaryKeys = tableData.columns.filter(column => column.primaryKey);
    const primaryKey = primaryKeys.length === 1 ? primaryKeys[0] : null;
    const showProfilePhotos = currentTable === "users";
    const relatedColumns = recordDisplayColumns[currentTable] || {};
    const hiddenColumns = [
        ...(recordHiddenColumns[currentTable] || []),
        ...(recordTableHiddenColumns[currentTable] || [])
    ];
    const displayColumns = tableData.columns
        .filter(column => !hiddenColumns.includes(column.name))
        .map(column => ({
            ...column,
            name: relatedColumns[column.name] || column.name
        }));
    const wrapper = document.createElement("div");
    wrapper.className = "database-records-wrap";
    const table = document.createElement("table");
    table.className = "database-records";

    const header = document.createElement("thead");
    const headerRow = document.createElement("tr");
    if (showProfilePhotos) {
        const photoHeader = document.createElement("th");
        photoHeader.textContent = "Foto";
        headerRow.appendChild(photoHeader);
    }
    displayColumns.forEach(column => {
        const cell = document.createElement("th");
        cell.textContent = getDatabaseLabel("columns", column.name);
        headerRow.appendChild(cell);
    });
    if (primaryKey) {
        const actionsHeader = document.createElement("th");
        actionsHeader.textContent = "Acciones";
        actionsHeader.className = "database-actions-heading";
        headerRow.appendChild(actionsHeader);
    }
    header.appendChild(headerRow);
    table.appendChild(header);

    const body = document.createElement("tbody");
    visibleRecords.forEach((record, index) => {
        const row = document.createElement("tr");
        row.dataset.recordIndex = index;

        if (showProfilePhotos) {
            const photoCell = document.createElement("td");
            photoCell.appendChild(createProfilePhotoElement(record));
            row.appendChild(photoCell);
        }

        displayColumns.forEach(column => {
            const cell = document.createElement("td");
            cell.textContent = getDatabaseDisplayValue(
                currentTable,
                column.name,
                record[column.name]
            );
            row.appendChild(cell);
        });

        if (primaryKey) {
            const actionsCell = document.createElement("td");
            actionsCell.className = "database-record-actions";
            const actions = document.createElement("div");
            actions.innerHTML = `
                <button class="sheet-button" type="button" data-record-action="edit">Editar</button>
                <button class="sheet-button delete" type="button" data-record-action="delete">Eliminar</button>
            `;
            actionsCell.appendChild(actions);
            row.appendChild(actionsCell);
        }

        body.appendChild(row);
    });
    table.appendChild(body);
    wrapper.appendChild(table);
    grid.appendChild(wrapper);
}

function createProfilePhotoElement(record) {
    const photo = document.createElement("img");
    photo.className = "database-profile-photo";
    photo.alt = `Foto de ${record.name}`;
    photo.src = record.profile_photo || "img/icons/user.png";
    const container = document.createElement("div");
    container.className = "database-profile-photo-container";
    container.appendChild(photo);
    if (!record.profile_photo) {
        return container;
    }

    const zoomButton = document.createElement("button");
    zoomButton.type = "button";
    zoomButton.className = "database-profile-photo-zoom";
    zoomButton.setAttribute("aria-label", `Ver foto de ${record.name}`);
    zoomButton.innerHTML = `
        <span class="icon-frame">
            <img src="img/icons/zoom.png" alt="" class="icon">
        </span>
    `;
    zoomButton.addEventListener("click", event => {
        event.stopPropagation();
        ImagePreview.open(record.profile_photo, `Foto de ${record.name}`, zoomButton);
    });
    container.appendChild(zoomButton);
    return container;
}

function getDatabaseDisplayValue(tableName, columnName, value) {
    if (value == null) {
        return "—";
    }
    if (tableName === "users" && columnName === "user_status") {
        return value === true || value === 1 || value === "1"
            || String(value).toLowerCase() === "true"
            ? "Activado"
            : "Desactivado";
    }
    if (tableName === "sheets" && columnName === "total" && Number(value) === 0) {
        return "Sin definir";
    }
    return String(value);
}

//#endregion

//#region Navigation

function filterDatabase() {
    if (currentTable) {
        if (tableData) {
            renderDatabaseRecords();
        }
        return;
    }

    renderDatabaseTables();
}

function manageDatabaseClick(event) {
    if (event.target.closest("[data-database-home]")) {
        openDatabaseHome(true);
        return;
    }

    const tableCard = event.target.closest("[data-table]");
    if (tableCard) {
        openDatabaseTable(tableCard.dataset.table, true);
        return;
    }

    const retry = event.target.closest("[data-database-retry]");
    if (retry) {
        retryDatabaseLoad();
        return;
    }

    const action = event.target.closest("[data-record-action]");
    if (!action) {
        return;
    }

    const row = action.closest("[data-record-index]");
    const record = visibleRecords[Number(row.dataset.recordIndex)];
    if (!record) {
        return;
    }
    if (action.dataset.recordAction === "edit") {
        openRecordModal("update", record);
    } else {
        deleteDatabaseRecord(record);
    }
}

function manageDatabaseMouseButton(event) {
    if (event.button === 3) {
        navigateDatabase(-1);
    } else if (event.button === 4) {
        navigateDatabase(1);
    }
}

function openDatabaseTable(table, saveHistory) {
    if (saveHistory) {
        saveDatabaseHistory(table);
    }
    loadDatabaseRecords(table);
}

function openDatabaseHome(saveHistory) {
    if (saveHistory && currentTable) {
        saveDatabaseHistory(null);
    }
    databaseRequestId++;
    currentTable = null;
    tableData = null;
    visibleRecords = [];
    rootDatabase.querySelector("#search-input").value = "";
    renderDatabaseTables();
}

function navigateDatabase(direction) {
    const nextPosition = databaseHistoryPosition + direction;
    if (nextPosition < 0 || nextPosition >= databaseHistory.length) {
        return;
    }

    databaseHistoryPosition = nextPosition;
    const state = databaseHistory[databaseHistoryPosition];
    if (state.table) {
        openDatabaseTable(state.table, false);
    } else {
        openDatabaseHome(false);
    }
}

function saveDatabaseHistory(table) {
    databaseHistory = databaseHistory.slice(0, databaseHistoryPosition + 1);
    databaseHistory.push({ table });
    databaseHistoryPosition++;
}

function updateDatabaseNavigation() {
    if (!rootDatabase) {
        return;
    }

    const back = rootDatabase.querySelector("#back");
    const forward = rootDatabase.querySelector("#forward");
    back.disabled = databaseHistoryPosition <= 0;
    forward.disabled = databaseHistoryPosition >= databaseHistory.length - 1;

    if (!currentTable) {
        indicatorDatabase.innerHTML = `
            <span class="breadcrumb-item active">Tablas</span>
        `;
        return;
    }

    indicatorDatabase.innerHTML = `
        <a class="breadcrumb-item link" data-database-home>Tablas</a>
        <span class="breadcrumb-separator">/</span>
        <span class="breadcrumb-item active"></span>
    `;
    indicatorDatabase.querySelector(".breadcrumb-item.active").textContent = getDatabaseLabel("tables", currentTable);
}

function updateDatabaseHeader() {
    const header = rootDatabase.querySelector("#database-header");
    header.textContent = currentTable
        ? `REGISTROS: ${getDatabaseLabel("tables", currentTable).toUpperCase()}`
        : "TABLAS";
}

function updateCreateRecordButton() {
    const button = rootDatabase.querySelector("#new-item");
    button.hidden = !["clients", "brands", "models", "users"].includes(currentTable);
    button.querySelector("span").textContent = "Nuevo registro";
}

//#endregion

//#region Record Forms

async function openRecordModal(mode, record = {}) {
    if (!tableData) {
        return;
    }

    const table = currentTable;
    const data = tableData;
    if (table === "sheets" && mode === "update") {
        await openSheetRecordModal(record, table, data);
        return;
    }

    const relationOptions = {};
    try {
        for (const column of data.columns) {
            const relation = recordRelationFields[table]?.[column.name];
            if (relation) {
                relationOptions[column.name] = await getRelationRecords(
                    relation.table
                );
            }
        }
    } catch (error) {
        console.error("Error cargando opciones de relaciones:", error);
        toast(error.message || "No se pudieron cargar las opciones.", true);
        return;
    }
    if (currentTable !== table || tableData !== data) {
        return;
    }

    const form = rootDatabase.querySelector("#database-record-form");
    const fields = rootDatabase.querySelector("#database-record-fields");
    const title = rootDatabase.querySelector("#database-record-title");
    form.dataset.mode = mode;
    title.textContent = mode === "create"
        ? `NUEVO REGISTRO: ${getDatabaseLabel("tables", currentTable).toUpperCase()}`
        : `EDITAR REGISTRO: ${getDatabaseLabel("tables", currentTable).toUpperCase()}`;
    openModal("database-record");
    fields.innerHTML = "";
    if (mode === "update") {
        form.dataset.recordIndex = String(visibleRecords.indexOf(record));
    } else {
        delete form.dataset.recordIndex;
    }

    data.columns.forEach(column => {
        if ((recordHiddenColumns[table] || []).includes(column.name)) {
            return;
        }
        if (column.primaryKey && (mode === "update" || column.name === "uuid")) {
            return;
        }

        const relation = recordRelationFields[table]?.[column.name];
        const selectOptions = recordSelectFields[table]?.[column.name];
        const group = document.createElement("div");
        group.className = "form-group";
        const label = document.createElement("label");
        label.className = "form-label";
        label.textContent = relation
            ? relation.label.toUpperCase()
            : getDatabaseLabel("columns", column.name);

        const input = document.createElement(
            relation || selectOptions ? "select" : "input"
        );
        const passwordField = table === "users"
            && column.name === "password";
        input.className = "form-input";
        input.name = column.name;
        input.required = column.notNull
            && !(mode === "create" && column.default !== null)
            && !(passwordField && mode === "update");
        if (passwordField) {
            input.minLength = 8;
        }
        label.htmlFor = `database-field-${column.name}`;
        input.id = label.htmlFor;
        group.append(label, input);
        fields.appendChild(group);

        if (relation) {
            const options = [...relationOptions[column.name]].sort(
                (first, second) =>
                    String(first[relation.textKey]).localeCompare(
                        String(second[relation.textKey]),
                        "es",
                        { sensitivity: "base" }
                    )
            );
            setDataSelectorOptions(input, options, {
                valueKey: relation.valueKey,
                labelKey: relation.textKey,
                placeholder:
                    `Seleccionar ${relation.label.toLowerCase()}`,
                title: `Seleccionar ${relation.label.toLowerCase()}`
            });
        } else if (selectOptions) {
            input.dataset.columnType = column.type;
            setDataSelectorOptions(input, selectOptions, {
                valueKey: "value",
                labelKey: "label",
                placeholder: "Seleccionar",
                title: "Seleccionar valor"
            });
        } else {
            input.dataset.columnType = column.type;
            input.type = getDatabaseInputType(column.type, column.name);
            if (input.type === "number") {
                input.step = /INT/i.test(column.type) ? "1" : "any";
            }
            if (mode === "create" && column.default !== null) {
                input.placeholder = `Por defecto: ${column.default}`;
            }
        }
        const value = passwordField
            ? ""
            : record[column.name]
                ?? (mode === "create" ? column.default : null);
        setDataSelectorValue(
            input,
            value == null
                ? ""
                : selectOptions && /BOOL/i.test(column.type)
                    ? (value === true || value === 1 || value === "1"
                        || value === "true" ? "true" : "false")
                    : value
        );

    });

    if (!isMobileTouchDevice()) {
        (
            fields.querySelector(".data-selector-trigger")
            || fields.querySelector("input, select")
        )?.focus();
    }
}

async function openSheetRecordModal(record, table, data) {
    let clients;
    let brands;
    let models;
    try {
        [clients, brands, models] = await Promise.all([
            getRelationRecords("clients"),
            getRelationRecords("brands"),
            getRelationRecords("models")
        ]);
    } catch (error) {
        console.error("Error cargando opciones de la ficha:", error);
        toast(error.message || "No se pudieron cargar las opciones.", true);
        return;
    }
    if (currentTable !== table || tableData !== data) {
        return;
    }

    const form = rootDatabase.querySelector("#database-record-form");
    const fields = rootDatabase.querySelector("#database-record-fields");
    const title = rootDatabase.querySelector("#database-record-title");
    form.dataset.mode = "update";
    form.dataset.uuid = record.uuid;
    title.textContent = "EDITAR FICHA";
    openModal("database-record");
    fields.innerHTML = `
        <div class="form-group">
            <label class="form-label" for="database-sheet-client">Cliente</label>
            <select class="form-input" id="database-sheet-client" name="client_uuid" required></select>
        </div>
        <div class="form-group">
            <label class="form-label" for="database-sheet-brand">Marca</label>
            <select class="form-input" id="database-sheet-brand" required></select>
        </div>
        <div class="form-group">
            <label class="form-label" for="database-sheet-model">Modelo</label>
            <select class="form-input" id="database-sheet-model" name="model_uuid" required></select>
        </div>
        <div class="form-group">
            <label class="form-label" for="database-sheet-plate">Matrícula</label>
            <input class="form-input" id="database-sheet-plate" name="plate" type="text" required>
        </div>
        <div class="form-group">
            <label class="form-label" for="database-sheet-mileage">Kilometraje</label>
            <input class="form-input" id="database-sheet-mileage" name="mileage" type="number" min="0" step="1">
        </div>
        <div class="form-group">
            <label class="form-label" for="database-sheet-date">Fecha</label>
            <input class="form-input" id="database-sheet-date" name="date" type="date" required>
        </div>
    `;

    const clientSelect = fields.querySelector("#database-sheet-client");
    const brandSelect = fields.querySelector("#database-sheet-brand");
    const modelSelect = fields.querySelector("#database-sheet-model");
    setSheetSelectOptions(clientSelect, clients, "uuid", "name", "cliente");
    setSheetSelectOptions(brandSelect, brands, "uuid", "name", "marca");

    const selectedModel = models.find(
        model => model.uuid === record.model_uuid
    );
    setDataSelectorValue(
        brandSelect,
        selectedModel?.brand_uuid || ""
    );
    setSheetModelOptions(
        modelSelect,
        models,
        brandSelect.value,
        record.model_uuid
    );
    brandSelect.addEventListener("change", () => {
        setSheetModelOptions(modelSelect, models, brandSelect.value);
    });

    setDataSelectorValue(clientSelect, record.client_uuid);
    fields.querySelector("#database-sheet-plate").value =
        record.plate || "";
    fields.querySelector("#database-sheet-mileage").value =
        record.mileage ?? "";
    fields.querySelector("#database-sheet-date").value = record.date || "";
    if (!isMobileTouchDevice()) {
        clientSelect.focus();
    }
}

async function getRelationRecords(tableName) {
    if (!relationRecordsCache[tableName]) {
        const response = await API.getDatabaseRecords(tableName);
        relationRecordsCache[tableName] = response.records;
    }
    return relationRecordsCache[tableName];
}

function getDatabaseInputType(type, columnName) {
    if (["password", "contraseña", "contrasena_hash"].includes(
        columnName.toLowerCase()
    )) {
        return "password";
    }
    if (["email", "correo"].includes(
        columnName.toLowerCase()
    )) {
        return "email";
    }
    if (/INT|REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL/i.test(type)) {
        return "number";
    }
    if (/DATE/i.test(type)) {
        return "date";
    }
    return "text";
}

//#endregion

//#region Record Actions

async function saveDatabaseRecord(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('[type="submit"]');
    const data = {};

    form.querySelectorAll("[name]").forEach(input => {
        const value = input.type === "password"
            ? input.value
            : input.value.trim();
        if (input.type === "password"
            && form.dataset.mode === "update"
            && value === "") {
            return;
        }
        if (form.dataset.mode === "create" && value === "" && input.placeholder) {
            return;
        }
        if (value === "") {
            data[input.name] = null;
        } else if (/BOOL/i.test(input.dataset.columnType || "")) {
            data[input.name] = value === "true";
        } else if (input.type === "number") {
            data[input.name] = Number(value);
        } else {
            data[input.name] = value;
        }
    });

    submitButton.disabled = true;
    try {
        let successMessage;
        if (form.dataset.mode === "create") {
            await API.createDatabaseRecord(currentTable, data);
            successMessage = "Registro creado.";
        } else if (currentTable === "sheets") {
            const headerData = {
                clienteUuid: form.querySelector('[name="client_uuid"]').value,
                modeloUuid: form.querySelector('[name="model_uuid"]').value,
                matricula: form.querySelector('[name="plate"]').value.trim(),
                kilometraje: form.querySelector('[name="mileage"]').value,
                fecha: form.querySelector('[name="date"]').value
            };
            await API.updateSheetMetadata(form.dataset.uuid, headerData);
            successMessage = "Hoja actualizada.";
        } else {
            const primaryKey = tableData.columns.find(column => column.primaryKey);
            const record = form.dataset.recordIndex !== undefined
                ? visibleRecords[Number(form.dataset.recordIndex)]
                : null;
            await API.updateDatabaseRecord(
                currentTable,
                primaryKey.name,
                record[primaryKey.name],
                data
            );
            successMessage = "Registro actualizado.";
        }

        closeModal("database-record");
        toast(successMessage);
        await refreshDatabaseTable();
    } catch (error) {
        console.error("Error guardando el registro:", error);
        toast(error.message || "No se pudo guardar el registro.", true);
    } finally {
        submitButton.disabled = false;
    }
}

async function deleteDatabaseRecord(record) {
    const primaryKey = tableData.columns.find(column => column.primaryKey);
    const confirmed = await showConfirmation(
        "Eliminar registro",
        `¿Seguro que deseas eliminar este registro?`
    );
    if (!confirmed) {
        return;
    }

    try {
        await API.deleteDatabaseRecord(
            currentTable,
            primaryKey.name,
            record[primaryKey.name]
        );
        toast("Registro eliminado.");
        await refreshDatabaseTable();
    } catch (error) {
        console.error("Error eliminando el registro:", error);
        toast(error.message || "No se pudo eliminar el registro.", true);
    }
}

async function refreshDatabaseTable(preserveSearch = false) {
    const table = currentTable;
    relationRecordsCache = {};
    await loadDatabaseTables();
    if (table && currentTable === table) {
        await loadDatabaseRecords(table, undefined, preserveSearch);
    }
}

function showDatabaseError(message, retryType) {
    const grid = rootDatabase.querySelector("#grid");
    grid.innerHTML = `
        <div class="empty-state database-error">
            <span></span>
            <button class="sheet-button" type="button" data-database-retry>
                Reintentar
            </button>
        </div>
    `;
    grid.querySelector("span").textContent = message;
    rootDatabase.dataset.retryDatabaseLoad = retryType;
}

function retryDatabaseLoad() {
    if (rootDatabase.dataset.retryDatabaseLoad === "tables") {
        loadDatabaseTables();
    } else if (currentTable) {
        loadDatabaseRecords(currentTable);
    }
}

//#endregion

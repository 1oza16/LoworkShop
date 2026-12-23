const SHEET_HEARTBEAT_MS = 15000;
const SHEET_FIELD_SELECTOR = 'input[id], select[id], textarea[id], [contenteditable="true"][id]';
const SHEET_SYNC_INPUT_SELECTOR = ".info-grid input, .labor-cost-input, .total-price-input";
const SHEET_SYNC_SELECT_SELECTOR = ".info-grid select[id]";
// Clave de presencia del selector de foto: no es un campo, es el modal abierto
const VEHICLE_IMAGE_FIELD = "vehicle-image";
const collaborationTabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

let collaborationSheetUuid = null;
let collaborationUserUuid = null;
let sheetBaseRevision = null;
let sheetConflict = false;
let conflictRevision = null;
let conflictDialogOpen = false;
let deferredRemoteRevision = null;
let notifiedRemoteRevision = null;
let focusedField = null;
let focusedSheetField = null;
let remoteFields = {};
let presenceContainer = null;
let renderedPresenceKey = null;
let remoteDialogOpen = false;
let sheetDeleted = false;

async function startSheetCollaboration(sheetUuid) {
    collaborationSheetUuid = sheetUuid;
    removeCollaborationElements(document);
    presenceContainer = document.createElement("div");
    presenceContainer.className = "presence-avatars";
    document.querySelector("#saveStatusBar .save-status-right")?.prepend(presenceContainer);

    sendPresence();
    try {
        const session = await API.getSession();
        collaborationUserUuid = session.user?.uuid || null;
    } catch (error) {
        console.error("No se pudo obtener la sesión:", error);
    }

    // Antes de pedir el estado: un guardado entre ambas llamadas no se pierde
    API.subscribe("sheet", handleSheetEvent, null, ["sheet-content", "sheet-presence", "sheet-deleted"]);
    try {
        const state = await API.getSheetState(sheetUuid);
        sheetBaseRevision = state.revision;
        setLastModifiedAt(state.modifiedAt);
        renderPresence(state.presence);
    } catch (error) {
        console.error("Error iniciando la colaboración de la hoja:", error);
    }

    document.addEventListener("focusin", handleFieldFocus);
    document.addEventListener("focusout", handleFieldFocus);
    new MutationObserver(updatePresenceField).observe(
        document.getElementById("vehicle-image-modal"),
        { attributes: true, attributeFilter: ["class"] }
    );
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            checkRemoteState();
        }
    });
    window.addEventListener("scroll", positionRemoteFieldLabels, true);
    window.addEventListener("resize", positionRemoteFieldLabels);
    window.addEventListener("pagehide", leaveSheetCollaboration);

    // Heartbeat: mantiene la presencia viva y revisa cambios perdidos (p. ej. al reconectar SSE)
    setInterval(() => {
        sendPresence();
        checkRemoteState();
    }, SHEET_HEARTBEAT_MS);
}

function sendPresence() {
    if (sheetDeleted) {
        return;
    }
    const typing = [...pendingFields.keys()];
    API.joinSheetPresence(collaborationSheetUuid, collaborationTabId, focusedField, typing)
        .catch(error => console.warn("No se pudo actualizar la presencia:", error));
}

// Quita los elementos de colaboración de un documento o copia; se usa antes de guardar la ficha
function removeCollaborationElements(root) {
    root.querySelectorAll(".presence-avatars, #remoteFieldLabels, #choiceOverlay")
        .forEach(element => element.remove());
    root.querySelectorAll(".remote-field-focus, .remote-field-typing")
        .forEach(element => element.classList.remove("remote-field-focus", "remote-field-typing"));
}

function leaveSheetCollaboration() {
    API.leaveSheetPresence(collaborationSheetUuid, collaborationTabId).catch(() => {});
}

function handleFieldFocus(event) {
    focusedSheetField = event.type === "focusin" ? getSheetFieldId(event.target) : null;
    updatePresenceField();
}

// El selector visible de un campo (select oculto) es un botón sin id: cuenta como su select
function getSheetFieldId(target) {
    if (!(target instanceof Element) || target.closest(".modal-overlay")) {
        return null;
    }

    const field = target.matches(".data-selector-trigger") ? target.previousElementSibling : target;
    return field?.id && field.matches(SHEET_FIELD_SELECTOR) ? field.id : null;
}

// Mientras el selector de foto está abierto, ese es el campo activo
function updatePresenceField() {
    const modal = document.getElementById("vehicle-image-modal");
    const field = modal.classList.contains("visible") ? VEHICLE_IMAGE_FIELD : focusedSheetField;

    if (field !== focusedField) {
        focusedField = field;
        sendPresence();
    }
}

// Elemento que se resalta: el botón visible del select y la foto o su botón de añadir
function getFieldElement(field) {
    if (field === VEHICLE_IMAGE_FIELD) {
        const hasImage = Boolean(document.getElementById("vehicle-image").getAttribute("src"));
        return document.getElementById(hasImage ? "vehicle-image" : "add-vehicle-image");
    }

    const element = document.getElementById(field);
    const trigger = element?.nextElementSibling;
    return element instanceof HTMLSelectElement && trigger?.classList.contains("data-selector-trigger")
        ? trigger
        : element;
}

async function checkRemoteState() {
    if (sheetDeleted) {
        return;
    }
    try {
        const state = await API.getSheetState(collaborationSheetUuid);
        renderPresence(state.presence);
        onRemoteRevision(state.revision);
    } catch (error) {
        if (error.status === 404) {
            showSheetDeletedDialog();
            return;
        }
        console.warn("No se pudo comprobar el estado de la hoja:", error);
    }
}

function handleSheetEvent(data, eventName) {
    if (data.uuid !== collaborationSheetUuid) {
        return;
    }

    if (eventName === "sheet-deleted") {
        showSheetDeletedDialog();
        return;
    }

    if (eventName === "sheet-presence") {
        renderPresence(data.presence);
        return;
    }

    // Los cambios de esta pestaña ya los gestiona el guardado
    if (data.origin !== collaborationTabId) {
        onRemoteRevision(data.revision);
    }
}

function onRemoteRevision(revision) {
    if (revision === sheetBaseRevision) {
        return;
    }

    // Se aplica al terminar el guardado en curso para no pisar la respuesta
    if (saving) {
        deferredRemoteRevision = revision;
        return;
    }

    if (sheetConflict) {
        return;
    }

    if (pendingChanges) {
        if (revision !== notifiedRemoteRevision) {
            notifiedRemoteRevision = revision;
            showRemoteChangeDialog();
        }
        return;
    }

    loadRemoteSheet();
}

function flushDeferredRemoteRevision() {
    if (deferredRemoteRevision === null) {
        return;
    }

    const revision = deferredRemoteRevision;
    deferredRemoteRevision = null;
    onRemoteRevision(revision);
}

async function loadRemoteSheet({ discardLocal = false } = {}) {
    const localRevision = changeRevision;

    try {
        const { html, revision } = await API.getSheetContent(collaborationSheetUuid);
        if (!discardLocal && (saving || pendingChanges || changeRevision !== localRevision)) {
            showRemoteChangeDialog();
            return;
        }

        applyRemoteSheet(html);
        await loadSheetHeaderOptions();
        sheetBaseRevision = revision;
        sheetConflict = false;
        pendingChanges = false;
        modifiedHeaderData = false;
        pendingFields.clear();
        notifiedRemoteRevision = null;
        clearTimeout(autoSaveTimer);
        updateSaveBar("saved");
        sendPresence();
    } catch (error) {
        if (error.status === 404) {
            showSheetDeletedDialog();
            return;
        }
        console.error("Error cargando la última versión de la hoja:", error);
        sheetConflict = false;
        toast("No se pudo cargar la última versión de la hoja.", true);
    }
}

async function isRemoteSheetMissing() {
    try {
        await API.getSheetState(collaborationSheetUuid);
        return false;
    } catch (error) {
        return error.status === 404;
    }
}

// Incluye el campo con foco: solo llega aquí sin cambios locales pendientes (o si el usuario decidió recargar)
function applyRemoteSheet(html) {
    const remoteDocument = new DOMParser().parseFromString(html, "text/html");

    remoteDocument.querySelectorAll(".editable-box[id]").forEach(remoteBox => {
        const localBox = document.getElementById(remoteBox.id);
        if (localBox && localBox.innerHTML !== remoteBox.innerHTML) {
            setEditableHtml(localBox, remoteBox.innerHTML);
        }
    });

    remoteDocument.querySelectorAll(SHEET_SYNC_INPUT_SELECTOR).forEach(remoteInput => {
        const localInput = remoteInput.id && document.getElementById(remoteInput.id);
        const value = remoteInput.getAttribute("value") ?? "";
        if (localInput && localInput.value !== value) {
            localInput.value = value;
        }
    });

    remoteDocument.querySelectorAll(SHEET_SYNC_SELECT_SELECTOR).forEach(remoteSelect => {
        const localSelect = document.getElementById(remoteSelect.id);
        if (localSelect && localSelect.value !== remoteSelect.value) {
            setDataSelectorValue(localSelect, remoteSelect.value);
        }
    });

    const remoteImage = remoteDocument.getElementById("vehicle-image");
    const localImage = document.getElementById("vehicle-image");
    if (remoteImage && localImage) {
        localImage.setAttribute("src", remoteImage.getAttribute("src") || "");
        localImage.dataset.imageId = remoteImage.dataset.imageId || "";
        updateModelImageState();
    }

    const remoteLabor = remoteDocument.getElementById("labor-section");
    if (remoteLabor && document.getElementById("labor-section")) {
        setLaborVisible(remoteLabor.style.display !== "none");
    }
}

// Reemplazar el HTML de un campo con foco mueve el cursor; se devuelve al final
function setEditableHtml(element, html) {
    const hadFocus = element === document.activeElement;
    element.innerHTML = html;
    if (hadFocus) {
        const range = document.createRange();
        range.selectNodeContents(element);
        range.collapse(false);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
    }
}

// Conflicto 409: otra sesión guardó antes. El guardado queda bloqueado hasta que el usuario decida
// Si el diálogo se cierra sin decidir, el siguiente 409 vuelve a mostrarlo
async function handleSheetConflict(revision) {
    if (conflictDialogOpen) {
        return;
    }

    sheetConflict = true;
    conflictRevision = revision;
    if (await isRemoteSheetMissing()) {
        showSheetDeletedDialog();
        return;
    }

    conflictDialogOpen = true;
    const choice = await showChoiceDialog(
        "Conflicto al guardar",
        "Otra sesión guardó cambios mientras editabas.",
        [
            { value: "reload", label: "Recargar" },
            { value: "overwrite", label: "Sobrescribir", primary: true }
        ]
    );
    conflictDialogOpen = false;

    if (choice === "reload") {
        loadRemoteSheet({ discardLocal: true });
    } else if (choice === "overwrite") {
        overwriteRemoteSheet();
    } else {
        toast("Tus cambios siguen sin guardar. Recarga la hoja o sobrescríbela para guardarlos.", true);
    }
}

function overwriteRemoteSheet() {
    sheetBaseRevision = conflictRevision;
    sheetConflict = false;
    saveSheet(true);
}

async function showRemoteChangeDialog() {
    if (remoteDialogOpen) {
        return;
    }

    remoteDialogOpen = true;
    const choice = await showChoiceDialog(
        "Hoja actualizada",
        "Esta hoja se actualizó en otra sesión y tienes cambios sin guardar.",
        [
            { value: "keep", label: "Seguir editando", primary: true },
            { value: "reload", label: "Recargar hoja" }
        ]
    );
    remoteDialogOpen = false;

    if (choice === "reload") {
        loadRemoteSheet({ discardLocal: true });
    }
}

async function showSheetDeletedDialog() {
    if (sheetDeleted) {
        return;
    }

    sheetDeleted = true;
    clearTimeout(autoSaveTimer);
    leaveSheetCollaboration();
    await showChoiceDialog(
        "Hoja eliminada",
        "Esta hoja se eliminó desde otra sesión.",
        [{ value: "back", label: "Volver a la aplicación", primary: true }]
    );
    returnToApplication();
}

// Cierra la pestaña de la hoja si la abrió la aplicación; si no, vuelve a la página principal
function returnToApplication() {
    window.close();
    window.location.replace("/");
}

// Solo se repinta si cambia la lista: las imágenes se recrean en cada render y parpadean
function renderPresence(users = []) {
    const presenceKey = JSON.stringify(users);
    if (presenceKey === renderedPresenceKey) {
        return;
    }
    renderedPresenceKey = presenceKey;

    renderPresenceAvatars(presenceContainer, users);

    // Un campo se resalta si otro usuario lo tiene enfocado o lo está modificando sin sincronizar
    remoteFields = {};
    users
        .filter(user => user.uuid !== collaborationUserUuid)
        .forEach(user => {
            const typingFields = user.typing;
            new Set([...user.fields, ...typingFields]).forEach(field => {
                const entry = remoteFields[field] || { names: [], typing: false };
                entry.names.push(user.name);
                entry.typing = entry.typing || typingFields.includes(field);
                remoteFields[field] = entry;
            });
        });
    renderRemoteFieldLabels();
}

function renderRemoteFieldLabels() {
    let layer = document.getElementById("remoteFieldLabels");
    if (!layer) {
        layer = document.createElement("div");
        layer.id = "remoteFieldLabels";
        document.body.append(layer);
    }

    document.querySelectorAll(".remote-field-focus, .remote-field-typing").forEach(element => {
        element.classList.remove("remote-field-focus", "remote-field-typing");
    });

    layer.replaceChildren(...Object.entries(remoteFields).map(([field, { names }]) => {
        const label = document.createElement("span");
        label.className = "remote-field-label";
        label.textContent = names.join(", ");
        label.dataset.field = field;
        return label;
    }));

    Object.entries(remoteFields).forEach(([field, { typing }]) => {
        const element = getFieldElement(field);
        element?.classList.add("remote-field-focus");
        if (typing) {
            element?.classList.add("remote-field-typing");
        }
    });
    positionRemoteFieldLabels();
}

function positionRemoteFieldLabels() {
    document.querySelectorAll("#remoteFieldLabels .remote-field-label").forEach(label => {
        const rect = getFieldElement(label.dataset.field)?.getBoundingClientRect();
        label.hidden = !rect || rect.bottom < 0 || rect.top > innerHeight;
        if (rect) {
            label.style.top = `${rect.top - 18}px`;
            label.style.left = `${rect.left}px`;
        }
    });
}

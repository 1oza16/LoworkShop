let autoSaveTimer = null;
let saving = false;
let pendingChanges = false;
let modifiedHeaderData = false;
let changeRevision = 0;
let headerRevision = 0;
let lastModifiedAt = null;
// Campos con cambios sin sincronizar: fieldId -> revisión del último cambio
const pendingFields = new Map();
const AUTO_SAVE_DELAY = 400;

// Actualizar la barra de guardado según el estado
function updateSaveBar(state){
    const stateElement = document.getElementById("saveState");
    const timeElement = document.getElementById("saveTime");

    stateElement.className = "save-state " + state;

    switch(state){
        case "saved":
            stateElement.textContent = "Guardado";
            timeElement.textContent = lastModifiedAt ? getTimeText(lastModifiedAt) : "";
            break;

        case "saving":
            stateElement.textContent = "Guardando...";
            break;

        case "pending":
            stateElement.textContent = "Cambios pendientes";
            break;

        case "error":
            stateElement.textContent = "Error en guardado";
            break;
    }

}

function getTimeText(date){
    return date.toLocaleTimeString(
        "es-ES",
        {
            hour:"2-digit",
            minute:"2-digit",
            second:"2-digit"
        }
    );
}

function updateSheetName(){
    const selectedText = id => document.getElementById(id)?.selectedOptions[0]?.textContent.trim() || "";
    const label = getSheetTitle({
        client_name: selectedText("sheet-client"),
        brand_name: selectedText("sheet-brand"),
        model_name: selectedText("sheet-model"),
        date: document.getElementById("sheet-date")?.value || ""
    });

    document.getElementById("saveFileName").textContent = label;
    document.title = label;
}

function setLastModifiedAt(timestamp) {
    if (!timestamp) {
        return;
    }
    lastModifiedAt = new Date(timestamp);
    updateSaveBar("saved");
}

function markAsModified(target = null) {
    pendingChanges = true;
    changeRevision++;
    lastModifiedAt = new Date();
    markFieldPending(target);
    updateSaveBar("pending");
    clearTimeout(autoSaveTimer);

    autoSaveTimer = setTimeout(() => {
        saveSheet(false);
    }, AUTO_SAVE_DELAY);
}

// Marca el campo como pendiente de sincronizar para que los demás lo vean
function markFieldPending(target) {
    const field = getSheetFieldId(target);
    if (!field) {
        return;
    }

    const isNew = !pendingFields.has(field);
    pendingFields.set(field, changeRevision);
    if (isNew) {
        sendPresence();
    }
}

// Quita los campos ya guardados; los cambios posteriores a la revisión siguen pendientes
function clearSavedFields(savedRevision) {
    let cleared = false;
    pendingFields.forEach((revision, field) => {
        if (revision <= savedRevision) {
            pendingFields.delete(field);
            cleared = true;
        }
    });
    if (cleared) {
        sendPresence();
    }
}

function markHeaderAsModified(target = null) {
    modifiedHeaderData = true;
    headerRevision++;
    updateSheetName();
    markAsModified(target);
}

// Permite solo números positivos con hasta 2 decimales (el backend valida el resto)
function sanitizeTotalInput(input) {
    const match = input.value.match(/^\d*(\.\d{0,2})?/);
    input.value = match ? match[0] : "";
}

// Guardar hoja 
async function saveSheet(force = true) {
    if (saving || sheetDeleted)
        return;

    // El autoguardado espera mientras hay un aviso abierto, para no reemplazar el diálogo
    if (!force && (!pendingChanges || sheetConflict || remoteDialogOpen))
        return;

    saving = true;
    updateSaveBar("saving");
    const savedRevision = changeRevision;
    const savedHeaderRevision = headerRevision;

    try {
        const uuid = document.querySelector('meta[name="ficha-uuid"]')?.content;
        const htmlClone = document.documentElement.cloneNode(true);
        removeCollaborationElements(htmlClone);
        const originalInfoGrid = document.querySelector(".info-grid");
        const clonedInfoGrid = htmlClone.querySelector(".info-grid");

        originalInfoGrid?.querySelectorAll("input").forEach(input => {
            clonedInfoGrid.querySelector(`#${input.id}`)
                ?.setAttribute("value", input.value);
        });
        originalInfoGrid?.querySelectorAll("select").forEach(select => {
            const clone = clonedInfoGrid.querySelector(`#${select.id}`);
            clone?.querySelectorAll("option").forEach(option => {
                option.toggleAttribute("selected", option.value === select.value);
            });
        });

        htmlClone.querySelectorAll(".data-selector-trigger").forEach(trigger => {
            if (trigger.previousElementSibling instanceof HTMLSelectElement) {
                trigger.previousElementSibling.hidden = false;
            }
            trigger.remove();
        });
        htmlClone.querySelector("#overlay-data-selector")?.remove();
        // Un modal abierto no debe quedar en la hoja guardada ni en el PDF
        htmlClone.querySelectorAll(".modal-overlay.visible").forEach(modal => modal.classList.remove("visible"));

        const bodyClone = htmlClone.querySelector("body");
        if (bodyClone) {
            bodyClone.dataset.canPrint = "false";
        }
        htmlClone.querySelectorAll(
            '[data-permission="sheet.pdf"], [data-permission="sheet.clear"]'
        ).forEach(control => {
            control.hidden = true;
        });

        document.querySelectorAll(".labor-cost-input, .total-price-input").forEach(input => {
            htmlClone.querySelector(`#${input.id}`)?.setAttribute("value", input.value);
        });

        const html = htmlClone.outerHTML;
        const pdfClone = htmlClone.cloneNode(true);

        pdfClone.querySelectorAll(".labor-cost-input, .total-price-input, .info-value").forEach(input => {
            const span = document.createElement("span");
            span.className = input.className;
            span.textContent = input instanceof HTMLSelectElement
                ? input.selectedOptions[0]?.textContent || ""
                : input.value;
            span.style.cssText = input.style.cssText;
            input.replaceWith(span);
        });

        const htmlPDF = "<!DOCTYPE html>\n" + pdfClone.outerHTML;
        const headerData = modifiedHeaderData
            ? {
                clienteUuid: document.getElementById("sheet-client").value,
                modeloUuid: document.getElementById("sheet-model").value,
                matricula: document.getElementById("sheet-license-plate").value.trim(),
                fecha: document.getElementById("sheet-date").value,
                kilometraje: document.getElementById("sheet-mileage").value,
                total: document.querySelector(".total-price-input")?.value || ""
            }
            : null;
        const resp = await API.saveSheet(uuid, html, htmlPDF, headerData, sheetBaseRevision, collaborationTabId);

        if (!resp.ok) {
            throw new Error(resp.error);
        }
        sheetBaseRevision = resp.revision;

        if (savedHeaderRevision === headerRevision) {
            modifiedHeaderData = false;
        }
        if (savedRevision === changeRevision) {
            pendingChanges = false;
            updateSaveBar("saved");
        }
        clearSavedFields(savedRevision);
    } catch (err) {
        console.error(err);
        if (err.conflict) {
            updateSaveBar("pending");
            handleSheetConflict(err.revision);
        } else {
            updateSaveBar("error");
            toast("No se pudo guardar la hoja. Inténtalo de nuevo.", true);
        }
    } finally {
        saving = false;
        flushDeferredRemoteRevision();
        if (savedRevision !== changeRevision && !sheetConflict) {
            clearTimeout(autoSaveTimer);
            autoSaveTimer = setTimeout(() => saveSheet(false), AUTO_SAVE_DELAY);
        }
    }

}

// Eventos de guardado automático y actualización de la barra superior
document.addEventListener("DOMContentLoaded", () => {
    updateSheetName();
    updateSaveBar("saved");
});

document.addEventListener("sheet-header-loaded", () => {
    updateSheetName();
});

document.addEventListener("change", (e)=>{
    if (e.target.matches(".total-price-input") && e.target.value === "") {
        e.target.value = "0.00";
        markHeaderAsModified(e.target);
    }
});

document.addEventListener("input", (e)=>{
    if (e.target.matches(".total-price-input")) {
        sanitizeTotalInput(e.target);
        markHeaderAsModified(e.target);
    } else if (e.target.closest(".info-grid") && e.target.matches("input")) {
        if (["sheet-client", "sheet-brand", "sheet-model", "sheet-license-plate", "sheet-date", "sheet-mileage"]
            .includes(e.target.id)) {
            markHeaderAsModified(e.target);
        } else {
            markAsModified(e.target);
        }
    } else if(e.target.closest(".editable-box")) {
        markAsModified(e.target);
    }
});

document.addEventListener("change",(e)=>{
    // Los modales (biblioteca, buscador) no son datos de la hoja
    if (e.target.closest(".modal-overlay")) {
        return;
    }

    if (e.target.closest(".info-grid")) {
        if (["sheet-client", "sheet-brand", "sheet-model", "sheet-license-plate", "sheet-date", "sheet-mileage"]
            .includes(e.target.id)) {
            markHeaderAsModified(e.target);
        } else {
            markAsModified(e.target);
        }
    } else if (
        e.target.matches("input") ||
        e.target.matches("select") ||
        e.target.matches("textarea")
    ){
        markAsModified(e.target);
    }
});
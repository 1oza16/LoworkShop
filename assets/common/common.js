let confirmationResolver = null;
let spinner = null;

function getPath() {
    const path = window.location.pathname.toLowerCase();
    if (path.includes("/stencil/") || path.includes("/notas/"))
        return "../";
    return "";
}

function isMobileTouchDevice() {
    const smallScreen = window.matchMedia("(max-width: 768px)").matches;
    const hasTouch = navigator.maxTouchPoints > 0;

    return smallScreen && hasTouch;
}

function isAndroidWebView() {
    const userAgent = navigator.userAgent;
    return /Android/i.test(userAgent) && /; wv\)/i.test(userAgent);
}

function bytesToBase64(bytes) {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
        binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
}

async function sendFileToNative(action, fileName, mimeType, fileData) {
    const bytes = new Uint8Array(fileData);
    const chunkSize = 1200;
    const chunkCount = Math.ceil(bytes.length / chunkSize);
    const transferId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    console.log(
        "LOWORKSHOP_PDF:START:"
        + JSON.stringify({
            id: transferId,
            action,
            name: fileName,
            mime: mimeType,
            count: chunkCount
        })
    );

    for (let index = 0; index < chunkCount; index += 1) {
        const chunk = bytes.slice(index * chunkSize, (index + 1) * chunkSize);
        console.log(
            "LOWORKSHOP_PDF:CHUNK:"
            + JSON.stringify({
                id: transferId,
                index,
                data: bytesToBase64(chunk)
            })
        );
    }

    console.log(
        "LOWORKSHOP_PDF:END:"
        + JSON.stringify({ id: transferId })
    );
}

async function sendPdfToNative(action, sheet) {
    const pdfData = await API.getSheetPdf(sheet.uuid);
    await sendFileToNative(action, getSheetFileName(sheet), "application/pdf", pdfData);
}

// Conversor a Base64
function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => { resolve(reader.result.split(',')[1]); };
        reader.onerror = reject;
        reader.readAsDataURL(file);
        }
    );
}

//#region Toast

function createToast(){
    if(document.getElementById("toast"))
        return;
    document.body.insertAdjacentHTML(
        "beforeend",
        `<div id="toast"></div>`
    );
}

function toast(msg, error = false) {
    createToast();
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = "visible" + (error ? " error" : "");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.className = "", 3000);
}

//#endregion

//#region Modals

function openModal(modalType) {
    const modal = document.querySelector(`#overlay-${modalType}`);
    if (modal) {
        modal.classList.add('visible');
        
        const textInputs = modal.querySelectorAll('input[type="text"]');
        textInputs.forEach(input => input.value = '');
        
        const fileInputs = modal.querySelectorAll('input[type="file"]');
        fileInputs.forEach(input => input.value = '');
        
        const preview = modal.querySelector(".modal-preview");
        if (preview) {
            preview.innerHTML = '<span>Selecciona una imagen</span>';
        }
    }
}

function closeModal(modalType) {
    const modal = document.querySelector(`#overlay-${modalType}`);
    if (modal) {
        modal.classList.remove('visible');
    }
}

async function sharePdf(sheet) {
    if (!sheet) {
        return;
    }

    const pdfName = getSheetFileName(sheet);
    const title = getSheetTitle(sheet);

    try {
        if (isAndroidWebView()) {
            await sendPdfToNative("share", sheet);
            return;
        }

        const pdfBuffer = await API.getSheetPdf(sheet.uuid);
        const file = new File(
            [pdfBuffer],
            pdfName,
            { type: "application/pdf" }
        );
        const shareData = {
            title,
            text: `PDF de la hoja ${title}`,
            files: [file]
        };

        if (
            navigator.share
            && (!navigator.canShare || navigator.canShare(shareData))
        ) {
            await navigator.share(shareData);
            return;
        }

        toast("Este entorno no permite compartir archivos PDF.", true);
    } catch (error) {
        if (error.name !== "AbortError") {
            console.error("Error compartiendo el PDF:", error);
            toast("No se pudo compartir el PDF.", true);
        }
    }
}

// Cerrar modal al presionar .btn-cancel o su overlay
document.addEventListener('click', (e) => {
    const modal = e.target.closest('.modal-overlay');
    if (modal) {
        // Si clickeaste en el overlay (fondo) o en botón cancelar
        if (e.target === modal || e.target.closest('.btn-cancel, .modal-close')) {
            const modalType = modal.id.replace('overlay-', '');
            closeModal(modalType);
        }
    }
});

//#endregion

//#region Confirmation panel

function createConfirmDialog() {
    if (document.getElementById("confirmOverlay"))
        return;

    const path = getPath();

    document.body.insertAdjacentHTML(
        "beforeend",
        `
<div class="modal-overlay" id="confirmOverlay">
    <div class="modal-box confirm-box">

        <div class="modal-header">
            <div class="icon-frame">
                <img id="confirmIcon" src="${path}img/favicon.ico" class="icon">
            </div>
            <h3 id="confirmTitle">Confirmar acción</h3>
            <button class="modal-close" id="confirmClose" type="button" aria-label="Cerrar">
                <img src="${path}img/icons/cancel-white.png" alt="">
            </button>
        </div>

        <div class="modal-body">
            <p id="confirmMessage">¿Seguro que deseas continuar?</p>

            <div class="modal-footer">
                <button class="btn-cancel" id="confirmNo">No</button>
                <button class="btn-primary" id="confirmYes">Sí</button>
            </div>
        </div>

    </div>
</div>
`
    );

    initializeConfirmDialog();

}

function showConfirmation(title, message) {
    createConfirmDialog();

    return new Promise(resolve => {
        confirmationResolver = resolve;
        document.getElementById("confirmTitle").textContent = title;
        document.getElementById("confirmMessage").textContent = message;
        document.getElementById("confirmOverlay").classList.add("visible");
    });
}

function closeConfirmation(result) {
    document.getElementById("confirmOverlay").classList.remove("visible");

    if (confirmationResolver) {
        confirmationResolver?.(result);
        confirmationResolver = null;
    }
}

// Inicialización de eventos del panel de confirmación
function initializeConfirmDialog() {
    document.getElementById("confirmYes").addEventListener("click",()=>{
        closeConfirmation(true);
    });

    document.getElementById("confirmNo").addEventListener("click",()=>{
        closeConfirmation(false);
    });

    document.getElementById("confirmClose").addEventListener("click",()=>{
        closeConfirmation(false);
    });

    document.getElementById("confirmOverlay").addEventListener("click",(e)=>{
        if (e.target.id === "confirmOverlay")
            closeConfirmation(false);
    });
}

//#endregion

//#region Choice dialog

let choiceResolver = null;

// Diálogo con varias opciones. Resuelve con el value elegido o null si se cierra
function showChoiceDialog(title, message, choices) {
    createChoiceDialog();

    return new Promise(resolve => {
        choiceResolver = resolve;
        document.getElementById("choiceTitle").textContent = title;
        document.getElementById("choiceMessage").textContent = message;
        document.getElementById("choiceActions").replaceChildren(
            ...choices.map(choice => {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = choice.label;
                button.className = choice.primary ? "btn-primary" : "btn-cancel";
                button.addEventListener("click", () => closeChoiceDialog(choice.value));
                return button;
            })
        );
        document.getElementById("choiceOverlay").classList.add("visible");
    });
}

function createChoiceDialog() {
    if (document.getElementById("choiceOverlay"))
        return;

    document.body.insertAdjacentHTML(
        "beforeend",
        `
<div class="modal-overlay" id="choiceOverlay">
    <div class="modal-box confirm-box">

        <div class="modal-header">
            <div class="icon-frame">
                <img src="${getPath()}img/favicon.ico" class="icon" alt="">
            </div>
            <h3 id="choiceTitle"></h3>
            <button class="modal-close" id="choiceClose" type="button" aria-label="Cerrar">
                <img src="${getPath()}img/icons/cancel-white.png" alt="">
            </button>
        </div>

        <div class="modal-body">
            <p id="choiceMessage"></p>
            <div class="modal-footer" id="choiceActions"></div>
        </div>

    </div>
</div>
`
    );

    document.getElementById("choiceClose").addEventListener("click", () => closeChoiceDialog(null));
    document.getElementById("choiceOverlay").addEventListener("click", (e) => {
        if (e.target.id === "choiceOverlay")
            closeChoiceDialog(null);
    });
}

function closeChoiceDialog(value) {
    document.getElementById("choiceOverlay").classList.remove("visible");

    const resolve = choiceResolver;
    choiceResolver = null;
    resolve?.(value);
}

//#endregion

//#region Spinner

function createSpinner(inMainContent = false) {
    if (spinner)
        return spinner;

    const path = getPath();

    spinner = document.createElement("div");
    spinner.className = "spinner-overlay";
    if (inMainContent)
        spinner.classList.add("main-content");
    spinner.innerHTML = `
        <div class="spinner-box">
            <img src="${path}img/favicon.ico" alt="Cargando">
        </div>
    `;

    return spinner;
}

function openSpinner(inMainContent = false) {
    if (document.querySelector(".spinner-overlay"))
        return;

    const container = inMainContent
        ? document.getElementById("mainContent")
        : null;

    const destination = container || document.body;

    destination.appendChild(createSpinner(Boolean(container)));
}

function closeSpinner() {
    spinner?.remove();
    spinner = null;
}

//#endregion

//#region Dropdown Menu

function initializeDropdowns() {
    document.addEventListener("click", (e) => {
        const btnOptions = e.target.closest(".btn-options");
        
        // Cerrar todos los dropdowns excepto el actual
        document.querySelectorAll(".dropdown-menu").forEach(menu => {
            const container = menu.closest(".dropdown-menu-container");
            const btn = container ? container.querySelector(".btn-options") : null;
            if (!btn || !btn.contains(e.target)) {
                menu.classList.remove("visible");
                if (container) container.classList.remove("active");
            }
        });

        // Abrir/cerrar el dropdown del botón clickeado
        if (btnOptions) {
            const container = btnOptions.closest(".dropdown-menu-container");
            const menu = container.querySelector(".dropdown-menu");

            const isVisible = menu.classList.toggle("visible");
            container.classList.toggle("active", isVisible);

            if (isVisible) {
                // Resetear max-height y overflow previos para medición correcta
                menu.style.maxHeight = "";
                menu.style.overflowY = "";

                const buttonRect = btnOptions.getBoundingClientRect();
                const menuHeight = menu.offsetHeight;
                const menuWidth = menu.offsetWidth;
                const viewportHeight = window.innerHeight;
                const viewportWidth = window.innerWidth;

                // Posicionamiento vertical inteligente (auto-flip hacia arriba si no hay espacio abajo)
                const spaceBelow = viewportHeight - buttonRect.bottom;
                const spaceAbove = buttonRect.top;

                if (spaceBelow < menuHeight && spaceAbove > spaceBelow) {
                    let topPos = buttonRect.top - menuHeight - 4;
                    if (topPos < 10) {
                        topPos = 10;
                        menu.style.maxHeight = `${buttonRect.top - 14}px`;
                        menu.style.overflowY = "auto";
                    }
                    menu.style.top = `${topPos}px`;
                } else {
                    let topPos = buttonRect.bottom + 4;
                    if (topPos + menuHeight > viewportHeight - 10) {
                        menu.style.maxHeight = `${viewportHeight - topPos - 10}px`;
                        menu.style.overflowY = "auto";
                    }
                    menu.style.top = `${topPos}px`;
                }

                // Posicionamiento horizontal inteligente
                let leftPos = buttonRect.right - menuWidth;
                if (leftPos < 10) {
                    leftPos = 10;
                } else if (leftPos + menuWidth > viewportWidth - 10) {
                    leftPos = viewportWidth - menuWidth - 10;
                }
                menu.style.left = `${leftPos}px`;
            }
        }
    });

    // Manejo de acciones del dropdown
    document.addEventListener("click", (e) => {
        const dropdownItem = e.target.closest(".dropdown-item");
        if (dropdownItem) {
            const action = dropdownItem.dataset.action;
            const container = dropdownItem.closest(".dropdown-menu-container");
            const menu = container.querySelector(".dropdown-menu");
            
            // Cerrar dropdown
            menu.classList.remove("visible");
            if (container) container.classList.remove("active");
            
            // Emitir evento personalizado para que otros scripts lo escuchen
            const event = new CustomEvent("dropdownAction", {
                detail: { action, container }
            });
            document.dispatchEvent(event);
        }
    });

    // Cerrar dropdowns al hacer scroll fuera de ellos
    document.addEventListener("scroll", (e) => {
        document.querySelectorAll(".dropdown-menu.visible").forEach(menu => {
            if (!menu.contains(e.target)) {
                menu.classList.remove("visible");
                const container = menu.closest(".dropdown-menu-container");
                if (container) container.classList.remove("active");
            }
        });
    }, { capture: true, passive: true });
}

// Inicializar dropdowns cuando el DOM esté listo
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeDropdowns);
} else {
    initializeDropdowns();
}

//#endregion

//#region Album extensions

function getValidImageExtensions() {
    return [".jpg", ".jpeg", ".png", ".webp", ".gif"];
}

function getImageExtensionFromName(name) {
    if (!name || typeof name !== "string") {
        return "";
    }

    const match = name.match(/\.([a-z0-9]+)$/i);
    if (!match) {
        return "";
    }

    const extension = `.${match[1].toLowerCase()}`;
    return getValidImageExtensions().includes(extension) ? extension : "";
}

function getImageExtensionFromUrl(url) {
    if (!url || typeof url !== "string") {
        return "";
    }

    try {
        const pathname = new URL(url).pathname;
        const match = pathname.match(/\.([a-z0-9]+)$/i);

        if (!match) {
            return ".jpg";
        }

        const extension = `.${match[1].toLowerCase()}`;
        return getValidImageExtensions().includes(extension) ? extension : "";
    } catch (error) {
        return "";
    }
}

//#endregion

//#region Helpers
function renderPresenceAvatars(container, users = []) {
    container.replaceChildren(...users.map(createPresenceAvatar));
    container.hidden = users.length === 0;
}

function createPresenceAvatar(user) {
    const avatar = document.createElement("span");
    avatar.className = "presence-avatar";
    avatar.title = user.name;

    const image = document.createElement("img");
    image.src = user.profile_photo || "/img/icons/user.png";
    image.alt = user.name;
    avatar.append(image);

    return avatar;
}

function setSheetSelectOptions(select, records, valueKey, labelKey, label) {
    const sortedRecords = [...records]
        .sort((first, second) =>
            String(first[labelKey]).localeCompare(
                String(second[labelKey]),
                "es",
                { sensitivity: "base" }
            )
        );
    setDataSelectorOptions(select, sortedRecords, {
        valueKey,
        labelKey,
        placeholder: `Seleccionar ${label}`,
        title: `Seleccionar ${label}`
    });
}

function setSheetModelOptions(select, models, brandUuid, selectedModelUuid = "") {
    const availableModels = models.filter(
        record => record.brand_uuid === brandUuid
    );
    setSheetSelectOptions(select, availableModels, "uuid", "name", "modelo");
    select.disabled = !brandUuid;
    setDataSelectorValue(select, selectedModelUuid);
}

function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function getSheetNameParts(sheet) {
    return {
        client: sheet.client_name || "",
        plate: sheet.plate || "",
        brand: sheet.brand_name || "",
        model: sheet.model_name || "",
        date: sheet.date || ""
    };
}

function formatSheetDate(isoDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : isoDate;
}

function getSheetTitle(sheet) {
    const { client, brand, model, date } = getSheetNameParts(sheet);
    const brandModel = [brand, model].filter(Boolean).join(" ");
    return [client, brandModel, formatSheetDate(date)]
        .filter(Boolean)
        .join(" - ") || "Hoja";
}

function getSheetFileName(sheet) {
    const { client, plate, model, date } = getSheetNameParts(sheet);
    const base = [client, plate, model, date]
        .map(value => value.trim().replace(/[<>:"/\\|?*]/g, "").toUpperCase())
        .filter(Boolean)
        .join("_");
    return `${base || "HOJA"}.pdf`;
}

//#endregion
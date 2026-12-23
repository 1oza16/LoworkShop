const PDFJS_WORKER_URL = "/assets/vendor/pdfjs/pdf.worker.min.mjs";
const PDFJS_STANDARD_FONTS_URL = "/assets/vendor/pdfjs/standard_fonts/";

const pdfPreview = document.getElementById("pdfPreview");
const pdfPreviewDialog = document.querySelector(".pdf-preview-dialog");
const pdfPreviewMessage = document.getElementById("pdfPreviewMessage");
const pdfPreviewViewport = document.getElementById("pdfPreviewViewport");
const pdfPreviewPageContainer = document.getElementById("pdfPreviewPageContainer");
const pdfPreviewThumbnails = document.getElementById("pdfPreviewThumbnails");
const pdfPreviewThumbnailList = document.getElementById("pdfPreviewThumbnailList");
const pdfPreviewPrevious = document.getElementById("pdfPreviewPrevious");
const pdfPreviewNext = document.getElementById("pdfPreviewNext");
const pdfPreviewPage = document.getElementById("pdfPreviewPage");
const pdfPreviewZoomOut = document.getElementById("pdfPreviewZoomOut");
const pdfPreviewZoomIn = document.getElementById("pdfPreviewZoomIn");
const pdfPreviewZoomValue = document.getElementById("pdfPreviewZoomValue");
const pdfPreviewFit = document.getElementById("pdfPreviewFit");
const pdfPreviewDownload = document.getElementById("pdfPreviewDownload");
const pdfPreviewShare = document.getElementById("pdfPreviewShare");
const pdfPreviewPrint = document.getElementById("pdfPreviewPrint");
const pdfPreviewClose = document.getElementById("pdfPreviewClose");
const imagePreview = document.getElementById("imagePreview");
const imagePreviewDialog = document.querySelector(".image-preview-dialog");
const imagePreviewTitle = document.getElementById("imagePreviewTitle");
const imagePreviewImage = document.getElementById("imagePreviewImage");
const imagePreviewClose = document.getElementById("imagePreviewClose");

const MIN_ZOOM = 0.25;
const PAGE_FIT_RATIO = 0.95;

let pdfjsPromise = null;
let loadingTask = null;
let pdfDocument = null;
let renderTask = null;
let thumbnailObserver = null;
let thumbnailRenderTasks = new Set();
let thumbnailsVisible = false;
let loadSequence = 0;
let renderSequence = 0;
let currentPage = 1;
let fitToPage = true;
let manualScale = 1;
let renderedScale = 0;
let maxScale = 0;
let imagePreviewPreviousFocus = null;
let previousFocus = null;
let currentSheet = null;

//#region PDF Preview

function loadPdfJs() {
    if (!pdfjsPromise) {
        pdfjsPromise = import("/assets/vendor/pdfjs/pdf.min.mjs").catch(error => {
            pdfjsPromise = null;
            throw error;
        });
    }
    return pdfjsPromise;
}

function updateControls() {
    const pageCount = pdfDocument?.numPages || 0;
    pdfPreviewPage.textContent = pageCount
        ? `${currentPage} / ${pageCount}`
        : "— / —";
    pdfPreviewPrevious.disabled = !pageCount || currentPage <= 1;
    pdfPreviewNext.disabled = !pageCount || currentPage >= pageCount;
    pdfPreviewZoomOut.disabled = !pageCount || !renderedScale || renderedScale <= MIN_ZOOM;
    pdfPreviewZoomIn.disabled = !pageCount || !renderedScale || renderedScale >= maxScale;
    pdfPreviewFit.disabled = !pageCount;
    pdfPreviewDownload.disabled = !pageCount;
    pdfPreviewShare.disabled = !pageCount;
    pdfPreviewPrint.disabled = !pageCount;
    pdfPreviewZoomValue.textContent = renderedScale
        ? `${Math.round(renderedScale * 100)}%`
        : "—";

    pdfPreviewThumbnailList.querySelectorAll(
        ".pdf-preview-thumbnail"
    ).forEach(button => {
        const isCurrentPage = Number(button.dataset.pageNumber) === currentPage;
        button.classList.toggle("is-current", isCurrentPage);
        if (isCurrentPage) {
            button.setAttribute("aria-current", "page");
            button.scrollIntoView({ block: "nearest" });
        } else {
            button.removeAttribute("aria-current");
        }
    });
}

function showMessage(message) {
    pdfPreviewMessage.textContent = message;
    pdfPreviewMessage.hidden = false;
    pdfPreviewViewport.hidden = true;
    pdfPreviewPageContainer.replaceChildren();
}

function clearThumbnails() {
    thumbnailObserver?.disconnect();
    thumbnailObserver = null;
    thumbnailRenderTasks.forEach(task => task.cancel());
    thumbnailRenderTasks.clear();
    pdfPreviewThumbnailList.replaceChildren();
    pdfPreviewThumbnails.hidden = true;
    thumbnailsVisible = false;
}

function syncThumbnailPane(sequence) {
    const shouldShow = (
        window.matchMedia("(min-width: 761px)").matches
        && Boolean(pdfDocument)
    );
    if (!shouldShow) {
        clearThumbnails();
        return;
    }
    if (thumbnailsVisible) {
        return;
    }

    thumbnailsVisible = true;
    pdfPreviewThumbnails.hidden = false;
    const buttons = [];

    for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber++) {
        const button = document.createElement("button");
        button.className = "pdf-preview-thumbnail";
        button.type = "button";
        button.dataset.pageNumber = String(pageNumber);
        button.setAttribute("aria-label", `Ir a la página ${pageNumber}`);

        const canvas = document.createElement("canvas");
        const label = document.createElement("span");
        label.className = "pdf-preview-thumbnail-label";
        label.textContent = String(pageNumber);
        button.append(canvas, label);
        button.addEventListener("click", () => {
            currentPage = pageNumber;
            updateControls();
            renderCurrentPage(loadSequence);
        });
        pdfPreviewThumbnailList.appendChild(button);
        buttons.push({ button, canvas, pageNumber });
    }

    if ("IntersectionObserver" in window) {
        const observer = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (!entry.isIntersecting) {
                    return;
                }
                observer.unobserve(entry.target);
                const button = entry.target;
                const pageNumber = Number(button.dataset.pageNumber);
                const canvas = button.querySelector("canvas");
                renderThumbnail(canvas, pageNumber, sequence);
            });
        }, {
            root: pdfPreviewThumbnails,
            rootMargin: "80px"
        });
        thumbnailObserver = observer;
        buttons.forEach(({ button }) => observer.observe(button));
    } else {
        buttons.forEach(({ canvas, pageNumber }) => {
            renderThumbnail(canvas, pageNumber, sequence);
        });
    }
}

async function renderThumbnail(canvas, pageNumber, sequence) {
    const activeDocument = pdfDocument;
    if (!activeDocument || sequence !== loadSequence) {
        return;
    }

    try {
        const page = await activeDocument.getPage(pageNumber);
        if (
            sequence !== loadSequence
            || activeDocument !== pdfDocument
            || !canvas.isConnected
        ) {
            return;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        const scale = 88 / baseViewport.width;
        const viewport = page.getViewport({ scale });
        const outputScale = Math.min(window.devicePixelRatio || 1, 1.5);
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) {
            throw new Error("No se pudo crear el canvas de miniatura.");
        }

        canvas.width = Math.ceil(viewport.width * outputScale);
        canvas.height = Math.ceil(viewport.height * outputScale);
        canvas.style.width = `${Math.ceil(viewport.width)}px`;
        canvas.style.height = `${Math.ceil(viewport.height)}px`;

        const task = page.render({
            canvas: null,
            canvasContext: context,
            viewport,
            transform: outputScale === 1
                ? null
                : [outputScale, 0, 0, outputScale, 0, 0]
        });
        thumbnailRenderTasks.add(task);
        try {
            await task.promise;
        } finally {
            thumbnailRenderTasks.delete(task);
        }
        if (canvas.isConnected) {
            canvas.parentElement.classList.add("is-rendered");
        }
    } catch (error) {
        if (
            error.name === "RenderingCancelledException"
            || sequence !== loadSequence
        ) {
            return;
        }
        console.error("Error mostrando la miniatura del PDF:", error);
    }
}

function releaseDocument() {
    renderSequence++;
    if (renderTask) {
        renderTask.cancel();
        renderTask = null;
    }
    clearThumbnails();

    const task = loadingTask;
    loadingTask = null;
    pdfDocument = null;
    if (task) {
        task.destroy().catch(error => {
            console.error("Error cerrando el PDF:", error);
        });
    }
}

async function openPdfPreview(sheet, trigger) {
    if (!API.hasPermission("sheet.pdf")) {
        toast("No tienes permiso para ver este PDF.", true);
        return;
    }

    const sequence = ++loadSequence;
    releaseDocument();
    currentSheet = sheet;
    previousFocus = trigger || document.activeElement;
    pdfPreview.hidden = false;
    pdfPreview.setAttribute("aria-hidden", "false");
    document.body.classList.add("pdf-preview-open");
    currentPage = 1;
    fitToPage = true;
    manualScale = 1;
    renderedScale = 0;
    pdfPreviewDialog.focus();

    try {
        const [pdfjs, pdfData] = await Promise.all([
            loadPdfJs(),
            API.getSheetPdf(sheet.uuid)
        ]);
        if (sequence !== loadSequence) {
            return;
        }

        pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        loadingTask = pdfjs.getDocument({
            data: new Uint8Array(pdfData),
            standardFontDataUrl: PDFJS_STANDARD_FONTS_URL,
            useWasm: false
        });
        const loadedDocument = await loadingTask.promise;
        if (sequence !== loadSequence) {
            return;
        }

        pdfDocument = loadedDocument;
        syncThumbnailPane(sequence);
        updateControls();
        await renderCurrentPage(sequence);
    } catch (error) {
        if (sequence !== loadSequence) {
            return;
        }
        console.error("Error cargando la vista previa del PDF:", error);
        showMessage(
            error.message === "HTTP 403"
                ? "No tienes permiso para ver este PDF."
                : "No se pudo cargar el PDF. Inténtalo de nuevo."
        );
    }
}

async function downloadPdf(sheet) {
    if (!API.hasPermission("sheet.pdf")) {
        toast("No tienes permiso para descargar este PDF.", true);
        return;
    }

    const pdfName = getSheetFileName(sheet);
    if (isAndroidWebView()) {
        try {
            await sendPdfToNative("save", sheet);
        } catch (error) {
            console.error("Error guardando el PDF:", error);
            toast("No se pudo guardar el PDF.", true);
        }
        return;
    }

    let objectUrl;
    try {
        const pdfData = await API.getSheetPdf(sheet.uuid);
        objectUrl = URL.createObjectURL(new Blob([pdfData], {
            type: "application/pdf"
        }));
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = pdfName;
        document.body.appendChild(link);
        link.click();
        link.remove();
    } catch (error) {
        console.error("Error descargando el PDF:", error);
        toast("No se pudo descargar el PDF.", true);
    } finally {
        if (objectUrl) {
            setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        }
    }
}

async function printPdf(sheet) {
    if (!API.hasPermission("sheet.pdf")) {
        toast("No tienes permiso para imprimir este PDF.", true);
        return;
    }

    let objectUrl;
    let printFrame;
    try {
        if (isAndroidWebView()) {
            await sendPdfToNative("print", sheet);
            return;
        }

        const pdfData = await API.getSheetPdf(sheet.uuid);
        objectUrl = URL.createObjectURL(new Blob([pdfData], {
            type: "application/pdf"
        }));
        printFrame = document.createElement("iframe");
        printFrame.className = "pdf-print-frame";
        printFrame.title = "PDF para imprimir";
        printFrame.setAttribute("aria-hidden", "true");
        printFrame.addEventListener("load", () => {
            const printWindow = printFrame.contentWindow;
            if (!printWindow) {
                printFrame.remove();
                URL.revokeObjectURL(objectUrl);
                toast("No se pudo abrir el PDF para imprimir.", true);
                return;
            }

            printWindow.addEventListener("afterprint", () => {
                printFrame.remove();
                URL.revokeObjectURL(objectUrl);
            }, { once: true });

            window.setTimeout(() => {
                try {
                    printWindow.focus();
                    printWindow.print();
                } catch (error) {
                    printFrame.remove();
                    URL.revokeObjectURL(objectUrl);
                    console.error("Error iniciando la impresión del PDF:", error);
                    toast("No se pudo iniciar la impresión del PDF.", true);
                }
            }, 100);
        }, { once: true });
        printFrame.src = objectUrl;
        document.body.appendChild(printFrame);
    } catch (error) {
        printFrame?.remove();
        if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
        }
        console.error("Error preparando el PDF para imprimir:", error);
        toast(
            error.message === "HTTP 403"
                ? "No tienes permiso para imprimir este PDF."
                : "No se pudo preparar el PDF para imprimir.",
            true
        );
    }
}

function changeZoom(factor) {
    fitToPage = false;
    manualScale = factor > 1
        ? Math.min(maxScale, renderedScale * factor)
        : Math.max(MIN_ZOOM, renderedScale * factor);
    renderCurrentPage(loadSequence);
}

async function renderCurrentPage(sequence) {
    if (!pdfDocument || pdfPreview.hidden) {
        return;
    }

    const currentRender = ++renderSequence;
    if (renderTask) {
        renderTask.cancel();
        renderTask = null;
    }

    const activeDocument = pdfDocument;
    pdfPreviewViewport.hidden = false;
    try {
        const page = await activeDocument.getPage(currentPage);
        if (
            currentRender !== renderSequence
            || sequence !== loadSequence
            || activeDocument !== pdfDocument
        ) {
            return;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        const viewportStyle = getComputedStyle(pdfPreviewViewport);
        const horizontalPadding = (
            parseFloat(viewportStyle.paddingLeft)
            + parseFloat(viewportStyle.paddingRight)
        );
        const verticalPadding = (
            parseFloat(viewportStyle.paddingTop)
            + parseFloat(viewportStyle.paddingBottom)
        );
        const availableWidth = Math.max(
            1,
            pdfPreviewViewport.clientWidth - horizontalPadding
        );
        const availableHeight = Math.max(
            1,
            pdfPreviewViewport.clientHeight - verticalPadding
        );
        const widthScale = availableWidth * PAGE_FIT_RATIO / baseViewport.width;
        const pageScale = Math.min(
            widthScale,
            availableHeight * PAGE_FIT_RATIO / baseViewport.height
        );
        maxScale = widthScale;
        renderedScale = fitToPage
            ? pageScale
            : Math.min(maxScale, Math.max(MIN_ZOOM, manualScale));
        const viewport = page.getViewport({ scale: renderedScale });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) {
            throw new Error("No se pudo crear el canvas para el PDF.");
        }

        canvas.width = Math.ceil(viewport.width * outputScale);
        canvas.height = Math.ceil(viewport.height * outputScale);
        canvas.style.width = `${Math.ceil(viewport.width)}px`;
        canvas.style.height = `${Math.ceil(viewport.height)}px`;
        canvas.setAttribute("aria-label", `Página ${currentPage}`);
        pdfPreviewPageContainer.replaceChildren(canvas);

        const task = page.render({
            canvas: null,
            canvasContext: context,
            viewport,
            transform: outputScale === 1
                ? null
                : [outputScale, 0, 0, outputScale, 0, 0]
        });
        renderTask = task;
        await task.promise;
        page.cleanup();

        if (currentRender === renderSequence) {
            renderTask = null;
            pdfPreviewMessage.hidden = true;
            pdfPreviewViewport.hidden = false;
            pdfPreviewViewport.scrollTop = 0;
            updateControls();
        }
    } catch (error) {
        if (
            error.name === "RenderingCancelledException"
            || currentRender !== renderSequence
            || sequence !== loadSequence
        ) {
            return;
        }
        renderTask = null;
        console.error("Error mostrando la página del PDF:", error);
        showMessage("No se pudo mostrar esta página del PDF.");
    }
}

function closePdfPreview() {
    loadSequence++;
    releaseDocument();
    pdfPreview.hidden = true;
    pdfPreview.setAttribute("aria-hidden", "true");
    document.body.classList.remove("pdf-preview-open");
    showMessage("Selecciona un PDF para previsualizarlo.");
    previousFocus?.focus();
    previousFocus = null;
}

//#endregion

//#region Image Preview

function openImagePreview(source, alt, trigger) {
    imagePreviewPreviousFocus = trigger || document.activeElement;
    imagePreviewTitle.textContent = alt
        ? `VISTA PREVIA - ${alt}`
        : "VISTA PREVIA IMAGEN";
    imagePreviewImage.src = source;
    imagePreviewImage.alt = alt || "Vista previa de imagen";
    imagePreview.hidden = false;
    imagePreview.setAttribute("aria-hidden", "false");
    document.body.classList.add("image-preview-open");
    imagePreviewDialog.focus();
}

function closeImagePreview() {
    imagePreview.hidden = true;
    imagePreview.setAttribute("aria-hidden", "true");
    document.body.classList.remove("image-preview-open");
    imagePreviewImage.removeAttribute("src");
    imagePreviewImage.alt = "";
    imagePreviewPreviousFocus?.focus();
    imagePreviewPreviousFocus = null;
}

//#endregion

//#region Preview Events

pdfPreviewClose.addEventListener("click", () => {
    closePdfPreview();
});

pdfPreview.addEventListener("click", event => {
    if (event.target === pdfPreview) {
        closePdfPreview();
    }
});
imagePreviewClose.addEventListener("click", () => {
    closeImagePreview();
});

imagePreview.addEventListener("click", event => {
    if (event.target === imagePreview) {
        closeImagePreview();
    }
});
pdfPreviewPrevious.addEventListener("click", () => {
    if (pdfDocument && currentPage > 1) {
        currentPage--;
        updateControls();
        renderCurrentPage(loadSequence);
    }
});
pdfPreviewNext.addEventListener("click", () => {
    if (pdfDocument && currentPage < pdfDocument.numPages) {
        currentPage++;
        updateControls();
        renderCurrentPage(loadSequence);
    }
});
pdfPreviewZoomOut.addEventListener("click", () => {
    changeZoom(1 / 1.15);
});
pdfPreviewZoomIn.addEventListener("click", () => {
    changeZoom(1.15);
});
pdfPreviewFit.addEventListener("click", () => {
    fitToPage = true;
    renderCurrentPage(loadSequence);
});
pdfPreviewShare.addEventListener("click", () => {
    sharePdf(currentSheet);
});
pdfPreviewDownload.addEventListener("click", () => {
    downloadPdf(currentSheet);
});
pdfPreviewPrint.addEventListener("click", () => {
    printPdf(currentSheet);
});
document.addEventListener("keydown", event => {
    if (!imagePreview.hidden && event.key === "Escape") {
        closeImagePreview();
    } else if (!pdfPreview.hidden && event.key === "Escape") {
        closePdfPreview();
    }
});
const pdfPreviewViewportObserver = new ResizeObserver(() => {
    if (!pdfPreview.hidden && pdfDocument) {
        syncThumbnailPane(loadSequence);
        renderCurrentPage(loadSequence);
    }
});
pdfPreviewViewportObserver.observe(pdfPreviewViewport);

window.PDFViewer = {
    open: openPdfPreview,
    print: printPdf
};

window.ImagePreview = {
    open: openImagePreview
};

//#endregion

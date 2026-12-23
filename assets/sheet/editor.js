let copiedFormat = null;
let formatBrushActive = false;
let currentFontSize = 14;

// Copiar formato de texto seleccionado
function copyFormat() {
    const selection = window.getSelection();

    if (!selection.rangeCount) return;

    let node = selection.anchorNode;

    if (node.nodeType === 3) {
        node = node.parentElement;
    }

    copiedFormat = {
        fontWeight: getComputedStyle(node).fontWeight,
        fontStyle: getComputedStyle(node).fontStyle,
        textDecoration: getComputedStyle(node).textDecoration,
        fontSize: getComputedStyle(node).fontSize
    };

    document.getElementById('copy-format-button').classList.add('toolbar-active');
}

// Aplicar formato copiado al texto seleccionado
function applyCopiedFormat() {
    if (!copiedFormat) return;

    const selection = window.getSelection();

    if (!selection.rangeCount) return;

    const range = selection.getRangeAt(0);

    if (range.collapsed) return;

    const span = document.createElement('span');

    span.style.fontWeight = copiedFormat.fontWeight;
    span.style.fontStyle = copiedFormat.fontStyle;
    span.style.textDecoration = copiedFormat.textDecoration;
    span.style.fontSize = copiedFormat.fontSize;

    try {
        range.surroundContents(
            span
        );
    } catch {
        document.execCommand(
            'insertHTML',
            false,
            `<span
                style="
                font-weight:${copiedFormat.fontWeight};
                font-style:${copiedFormat.fontStyle};
                text-decoration:${copiedFormat.textDecoration};
                font-size:${copiedFormat.fontSize};
                ">
                ${range.toString()}
            </span>`
        );
    }
}

// Función que decide si copiar o aplicar formato
function handleFormatBrushClick() {
    if (!formatBrushActive) {
        copyFormat();

        formatBrushActive = true;
        document.getElementById('copy-format-button').classList.add('toolbar-active');
    } else {
        formatBrushActive = false;
        document.getElementById('copy-format-button').classList.remove('toolbar-active');
    }
}

// Aplicar formato copiado si el pincel está activo
function applyActiveFormatBrush() {
    if (!formatBrushActive) return;

    const selection = window.getSelection();

    if (!selection.rangeCount) return;

    const range = selection.getRangeAt(0);

    if (range.collapsed) return;

    applyCopiedFormat();
}

// Actualizar estado de los botones del toolbar según el estilo del texto seleccionado
function updateToolbarState() {
    updateToolbarButton('btnBold', 'bold');
    updateToolbarButton('btnItalic','italic');
    updateToolbarButton('btnUnderline','underline');
    updateToolbarButton('btnLista','insertUnorderedList');
    updateToolbarButton('btnListaNumerada','insertOrderedList');
}

// Actualizar el estado de un botón según el comando de edición
function updateToolbarButton(buttonId, command) {
    const button = document.getElementById(buttonId);

    if (!button) return;

    try {
        if (document.queryCommandState(command)) {
            button.classList.add('active');
        } else {
            button.classList.remove('active');
        }
    } catch {}
}

// Cambiar tamaño de fuente del texto seleccionado
function changeSelectedTextSize(delta) {
    const selection = window.getSelection();

    if (!selection.rangeCount) return;

    const range = selection.getRangeAt(0);

    if (range.collapsed) return;

    const newSize = currentFontSize + delta;

    const span = document.createElement('span');

    span.style.fontSize = `${newSize}px`;

    try {
        range.surroundContents(span);
    } catch {
        document.execCommand('insertHTML', false, `<span style="font-size:${newSize}px">${range.toString()}</span>`);
    }

    currentFontSize = newSize;
    updateFontSizeToolbar();
}

// Obtener tamaño de fuente del texto seleccionado
function getSelectedFontSize() {
    const selection = window.getSelection();

    if (!selection.rangeCount) return 14;

    let node = selection.anchorNode;

    if (!node) return 14;

    if (node.nodeType === 3) {
        node = node.parentElement;
    }

    const editable = node.closest?.('.editable-box');

    if (!editable) return 14;

    const size = parseFloat(getComputedStyle(node).fontSize);
    return Math.round(size);
}

// Actualizar tamaño de fuente en el toolbar
function updateFontSizeToolbar() {
    currentFontSize = getSelectedFontSize();
    document.getElementById('fontSizeDisplay').textContent = currentFontSize;
}

// Actualizar estado del toolbar al cambiar el texto seleccionado
document.addEventListener('selectionchange', () => {
        updateToolbarState();
        updateFontSizeToolbar();
    }
);
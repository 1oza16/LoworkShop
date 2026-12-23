let dataSelectorState = null;
const dataSelectorBindings = new WeakMap();
const dataSelectorTriggerBindings = new WeakMap();
const dataSelectorChangeBindings = new WeakSet();
const dataSelectorScriptUrl = document.currentScript?.src;
let dataSelectorModal = null;

function getDataSelectorAssetUrl(relativePath) {
    if (!dataSelectorScriptUrl) {
        return relativePath;
    }
    return new URL(relativePath, dataSelectorScriptUrl).href;
}

function createDataSelectorModal() {
    if (dataSelectorModal?.isConnected) {
        return;
    }

    document.getElementById("overlay-data-selector")?.remove();
    const faviconUrl = getDataSelectorAssetUrl("../../img/favicon.ico");
    const searchIconUrl = getDataSelectorAssetUrl("../../img/icons/tracker.png");
    const closeIconUrl = getDataSelectorAssetUrl("../../img/icons/cancel-white.png");
    document.body.insertAdjacentHTML("beforeend", `
        <div
            class="modal-overlay"
            id="overlay-data-selector"
            data-selector-overlay="true"
        >
            <div class="modal-box data-selector-modal" role="dialog" aria-modal="true">
                <div class="modal-header">
                    <div class="icon-frame">
                        <img src="${faviconUrl}" alt="isologo" width="30px">
                    </div>
                    <h3 id="data-selector-title">Seleccionar dato</h3>
                    <button class="modal-close" type="button" aria-label="Cerrar">
                        <img src="${closeIconUrl}" alt="">
                    </button>
                </div>
                <div class="modal-body">
                    <div class="data-selector-search">
                        <img
                            class="data-selector-search-icon"
                            src="${searchIconUrl}"
                            alt=""
                            aria-hidden="true"
                        >
                        <input
                            id="data-selector-search"
                            type="search"
                            placeholder="Buscar..."
                            autocomplete="off"
                        >
                    </div>
                    <div
                        class="data-selector-items"
                        id="data-selector-items"
                        aria-live="polite"
                    ></div>
                    <div class="modal-footer">
                        <button class="btn-cancel" type="button">Cancelar</button>
                        <button
                            class="btn-primary"
                            id="data-selector-confirm"
                            type="button"
                            hidden
                        >Aceptar</button>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modal = document.getElementById("overlay-data-selector");
    dataSelectorModal = modal;
    modal.querySelector("#data-selector-search").addEventListener(
        "input",
        event => renderDataSelectorItems(event.currentTarget.value)
    );
    modal.querySelector("#data-selector-items").addEventListener(
        "click",
        event => {
            const itemButton = event.target.closest(
                "[data-data-selector-value]"
            );
            if (!itemButton || !dataSelectorState) {
                return;
            }

            const select = dataSelectorState.select;
            const value = itemButton.dataset.dataSelectorValue;
            if (select.multiple) {
                const selectedValues = dataSelectorState.selectedValues;
                const valueIndex = selectedValues.indexOf(value);
                if (valueIndex === -1) {
                    selectedValues.push(value);
                } else {
                    selectedValues.splice(valueIndex, 1);
                }
                renderDataSelectorItems(
                    modal.querySelector("#data-selector-search").value
                );
                return;
            }

            setDataSelectorValue(select, value, true);
            closeModal("data-selector");
        }
    );
    modal.querySelector("#data-selector-confirm").addEventListener(
        "click",
        () => {
            if (dataSelectorState?.select.multiple) {
                setDataSelectorValue(
                    dataSelectorState.select,
                    dataSelectorState.selectedValues,
                    true
                );
            }
            closeModal("data-selector");
        }
    );
}

function normalizeDataSelectorItems(items, config) {
    const getValue = config.getValue
        || (item => item[config.valueKey ?? "value"]);
    const getLabel = config.getLabel
        || (item => item[config.labelKey ?? "label"]);
    const getDescription = config.getDescription
        || (item => item[config.descriptionKey ?? "description"] || "");
    const getImage = config.getImage
        || (item => item[config.imageKey ?? "image"] || "");
    const getSearchText = config.getSearchText
        || (item => `${getLabel(item)} ${getDescription(item)}`);

    return items.map(item => {
        const descriptionLines = [getDescription(item)].flat()
            .filter(Boolean)
            .map(String);
        return {
            value: String(getValue(item) ?? ""),
            label: String(getLabel(item) ?? ""),
            description: descriptionLines.join(" "),
            descriptionLines,
            image: String(getImage(item) ?? ""),
            searchText: String(getSearchText(item) ?? "")
                .toLocaleLowerCase("es")
        };
    });
}

function setDataSelectorOptions(select, items, config = {}) {
    const normalizedItems = normalizeDataSelectorItems(items, config);
    const placeholderLabel = config.placeholder || "Seleccionar";
    const selectorItems = config.includePlaceholder
        ? [{
            value: "",
            label: placeholderLabel,
            description: "",
            image: "",
            searchText: placeholderLabel.toLocaleLowerCase("es"),
            alwaysVisible: true
        }, ...normalizedItems.filter(item => item.value !== "")]
        : normalizedItems;
    const selectedValue = select.value;
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = placeholderLabel;
    select.replaceChildren(placeholder);

    normalizedItems.forEach(item => {
        const option = document.createElement("option");
        option.value = item.value;
        option.textContent = item.label;
        select.appendChild(option);
    });

    if (normalizedItems.some(item => item.value === selectedValue)) {
        select.value = selectedValue;
    }

    dataSelectorBindings.set(select, {
        items: selectorItems,
        config
    });
    bindDataSelector(select);
    syncDataSelector(select);
}

function bindDataSelector(select) {
    if (!dataSelectorBindings.has(select)) {
        dataSelectorBindings.set(
            select,
            createNativeDataSelectorBinding(select)
        );
    }

    let trigger = select.nextElementSibling;
    if (!trigger?.classList.contains("data-selector-trigger")) {
        trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = "data-selector-trigger";
        trigger.setAttribute("aria-haspopup", "dialog");
        trigger.setAttribute("aria-controls", "overlay-data-selector");
        trigger.innerHTML = `
            <span class="data-selector-trigger-label"></span>
            <span class="data-selector-trigger-caret" aria-hidden="true">▾</span>
        `;
        select.insertAdjacentElement("afterend", trigger);
    }

    let duplicate = trigger.nextElementSibling;
    while (
        duplicate?.classList.contains("data-selector-trigger")
        && !dataSelectorTriggerBindings.has(duplicate)
    ) {
        const next = duplicate.nextElementSibling;
        duplicate.remove();
        duplicate = next;
    }

    if (!dataSelectorTriggerBindings.has(trigger)) {
        trigger.addEventListener("click", () => openDataSelector(select));
        dataSelectorTriggerBindings.set(trigger, select);
    }
    if (!dataSelectorChangeBindings.has(select)) {
        select.addEventListener("change", () => syncDataSelector(select));
        dataSelectorChangeBindings.add(select);
    }

    trigger.classList.toggle("form-input", select.classList.contains("form-input"));
    select.hidden = true;
    syncDataSelector(select);
}

function syncDataSelector(select) {
    const trigger = select.nextElementSibling;
    if (!trigger?.classList.contains("data-selector-trigger")) {
        return;
    }

    trigger.disabled = select.disabled;
    const selectedLabels = [...select.selectedOptions].map(
        option => option.textContent
    );
    trigger.querySelector(".data-selector-trigger-label").textContent =
        selectedLabels.length > 0
            ? selectedLabels.join(", ")
            : dataSelectorBindings.get(select)?.config.placeholder
                || "Seleccionar";
    trigger.classList.toggle(
        "has-value",
        select.selectedOptions.length > 0
    );
}

function setDataSelectorValue(select, value, notify = false) {
    if (select.multiple) {
        const values = Array.isArray(value)
            ? value
            : value ? [value] : [];
        [...select.options].forEach(option => {
            option.selected = values.includes(option.value);
        });
    } else {
        select.value = value;
    }
    syncDataSelector(select);
    if (notify) {
        select.dispatchEvent(new Event("change", { bubbles: true }));
    }
}

function openDataSelector(select) {
    const binding = dataSelectorBindings.get(select);
    if (!binding) {
        return;
    }

    createDataSelectorModal();
    dataSelectorState = {
        select,
        items: binding.items,
        config: binding.config,
        selectedValues: select.multiple
            ? [...select.selectedOptions].map(option => option.value)
            : []
    };
    document.getElementById("data-selector-title").textContent =
        binding.config.title || "Seleccionar dato";
    document.getElementById("data-selector-confirm").hidden =
        !select.multiple;
    const search = document.getElementById("data-selector-search");
    search.value = "";
    search.placeholder =
        binding.config.searchPlaceholder || "Buscar...";
    renderDataSelectorItems("");
    openModal("data-selector");
    if (!isMobileTouchDevice()) {
        search.focus();
    }
}

function renderDataSelectorItems(query) {
    if (!dataSelectorState) {
        return;
    }

    const normalizedQuery = query.trim().toLocaleLowerCase("es");
    const filteredItems = dataSelectorState.items.filter(item =>
        item.alwaysVisible || item.searchText.includes(normalizedQuery)
    );
    const list = document.getElementById("data-selector-items");
    list.replaceChildren();

    if (filteredItems.length === 0) {
        const empty = document.createElement("div");
        empty.className = "data-selector-empty";
        empty.textContent = "No se encontraron resultados.";
        list.appendChild(empty);
        return;
    }

    filteredItems.forEach(item => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "data-selector-item";
        button.dataset.dataSelectorValue = item.value;
        const selectedValues = dataSelectorState.select.multiple
            ? dataSelectorState.selectedValues
            : [...dataSelectorState.select.selectedOptions]
                .map(option => option.value);
        button.setAttribute(
            "aria-selected",
            selectedValues.includes(item.value) ? "true" : "false"
        );

        const imageContainer = createDataSelectorImage(item);

        const text = document.createElement("span");
        text.className = "data-selector-item-text";
        const label = document.createElement("span");
        label.className = "data-selector-item-label";
        label.textContent = item.label;
        text.appendChild(label);
        const descriptionLines = item.descriptionLines
            ?? (item.description ? [item.description] : []);
        if (descriptionLines.length > 1) {
            const meta = document.createElement("span");
            meta.className = "data-selector-item-meta";
            const half = Math.ceil(descriptionLines.length / 2);
            [descriptionLines.slice(0, half), descriptionLines.slice(half)]
                .forEach(columnLines => {
                    const column = document.createElement("span");
                    column.className = "data-selector-item-meta-col";
                    columnLines.forEach(line => {
                        const description = document.createElement("span");
                        description.className = "data-selector-item-description";
                        description.textContent = line;
                        column.appendChild(description);
                    });
                    meta.appendChild(column);
                });
            text.appendChild(meta);
        } else if (descriptionLines.length) {
            const description = document.createElement("span");
            description.className = "data-selector-item-description";
            description.textContent = descriptionLines[0];
            text.appendChild(description);
        }

        button.append(imageContainer, text);
        list.appendChild(button);
    });
}

function createDataSelectorImage(item) {
    const container = document.createElement("span");
    container.className = "data-selector-item-image";

    const showInitial = () => {
        const initial = document.createElement("span");
        initial.className = "data-selector-item-initial";
        initial.textContent = item.label.charAt(0).toUpperCase() || "?";
        container.replaceChildren(initial);
    };

    if (!item.image) {
        showInitial();
        return container;
    }

    const image = document.createElement("img");
    image.src = item.image;
    image.alt = "";
    image.addEventListener("error", showInitial);
    container.appendChild(image);
    return container;
}

function createNativeDataSelectorBinding(select) {
    const label = select.labels?.[0]?.textContent.trim()
        || "Seleccionar dato";
    return {
        items: [...select.options].map(option => ({
            value: option.value,
            label: option.textContent,
            description: "",
            image: "",
            searchText: option.textContent.toLocaleLowerCase("es"),
            alwaysVisible: option.value === ""
        })),
        config: {
            placeholder: select.options[0]?.value === ""
                ? select.options[0].textContent
                : "Seleccionar",
            title: label,
            native: true
        }
    };
}

function refreshNativeDataSelectorBinding(select) {
    const binding = dataSelectorBindings.get(select);
    if (!binding?.config.native) {
        return;
    }

    const refreshedBinding = createNativeDataSelectorBinding(select);
    binding.items = refreshedBinding.items;
    binding.config = refreshedBinding.config;
}

function bindDataSelectorTree(root) {
    if (root instanceof HTMLSelectElement) {
        bindDataSelector(root);
    }
    root.querySelectorAll("select").forEach(bindDataSelector);
}

function initializeDataSelectorBindings() {
    bindDataSelectorTree(document);

    const observer = new MutationObserver(mutations => {
        const selects = new Set();
        mutations.forEach(mutation => {
            if (mutation.target instanceof HTMLSelectElement) {
                selects.add(mutation.target);
            }
            mutation.addedNodes.forEach(node => {
                if (!(node instanceof Element)) {
                    return;
                }
                if (node instanceof HTMLSelectElement) {
                    selects.add(node);
                }
                node.querySelectorAll("select").forEach(select => {
                    selects.add(select);
                });
            });
        });

        selects.forEach(select => {
            refreshNativeDataSelectorBinding(select);
            bindDataSelector(select);
        });
    });
    observer.observe(document.body, {
        childList: true,
        subtree: true
    });
}

initializeDataSelectorBindings();

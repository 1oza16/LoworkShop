// Hacer funciones de llamadas API aqui. Ejemplo:
async function request(url, method, payload = null) {
    const options = {
        method,
        headers: {
            "Content-Type": "application/json"
        }
    };

    if (payload !== null) {
        options.body = JSON.stringify(payload);
    }

    const response = await fetch(url, options);
    redirectIfUnauthorized(response, url);

    const data = await response.json();

    if (!response.ok || data.ok === false) {
        const error = new Error(data.error || `HTTP ${response.status}`);
        error.conflict = data.conflict === true;
        error.revision = data.revision;
        error.newName = data.newName;
        throw error;
    }

    return data;
}

async function get(url, options = {}) {
    const response = await fetch(url, options);
    redirectIfUnauthorized(response, url);

    if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }

    const data = await response.json();

    if (data.ok === false) {
        throw new Error(data.error || "Error desconocido");
    }

    return data;
}

async function getHtml(url) {
    const response = await fetch(url);
    redirectIfUnauthorized(response, url);

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    return response.text();
}

async function getBinary(url) {
    const response = await fetch(url, { cache: "no-store" });
    redirectIfUnauthorized(response, url);

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    return response.arrayBuffer();
}

function redirectIfUnauthorized(response, url) {
    if (response.status === 401 && url !== "/api/auth/login") {
        window.location.replace("/login.html");
    }
}

async function post(url, payload) {
    return request(url, "POST", payload);
}

async function put(url, payload) {
    return request(url, "PUT", payload);
}

async function del(url, payload) {
    return request(url, "DELETE", payload);
}

let currentPermissions = new Set();

const API = {
    setPermissions(permissions) {
        currentPermissions = new Set(
            Array.isArray(permissions) ? permissions : []
        );
    },
    hasPermission(permission) {
        return currentPermissions.has(permission);
    },

    // SSE
    subscribe(channel, onUpdate, signal = null, eventNames = ["update"]) {
        if (!("EventSource" in window)) {
            console.warn("EventSource no soportado en este entorno.");
            return null;
        }

        if (signal?.aborted) {
            return null;
        }

        const source = new EventSource(
            `/api/stream/${encodeURIComponent(channel)}`
        );
        let checkingSession = false;
        eventNames.forEach(eventName => {
            source.addEventListener(eventName, event => {
                if (!signal?.aborted && typeof onUpdate === "function") {
                    onUpdate(JSON.parse(event.data || "{}"), eventName);
                }
            });
        });
        source.addEventListener("error", async () => {
            if (checkingSession || signal?.aborted) {
                return;
            }
            checkingSession = true;
            try {
                const session = await API.getSession();
                if (!session.authenticated) {
                    window.location.replace("/login.html");
                }
            } catch (error) {
                console.error("Error comprobando la sesión:", error);
            } finally {
                checkingSession = false;
            }
        });

        signal?.addEventListener(
            "abort",
            () => source.close(),
            { once: true }
        );

        return source;
    },

    // GET
    getIndexCars() {
        return get("/api/get-cars-index");
    },
    getIndexCovers() {
        return get("/api/get-covers-index");
    },
    listSheets() {
        return get("/api/list-sheets");
    },
    getDatabaseTables() {
        return get("/api/database/tables");
    },
    getStatisticsData(signal) {
        return get("/api/statistics/data", { signal });
    },
    getDatabaseRecords(table) {
        return get(`/api/database/records?table=${encodeURIComponent(table)}`);
    },
    getCalendarEvents(start, end, signal) {
        const query = new URLSearchParams({ start, end });
        return get(`/api/events?${query}`, { signal });
    },
    getCalendarWorkers() {
        return get("/api/calendar/workers");
    },
    getSession() {
        return get("/api/auth/session");
    },
    getImage(id) {
        return `/api/get-image/${id}`;
    },
    loadView(view) {
        return getHtml(`/api/get-view/${view}`);
    },
    loadSheet(sheetUuid) {
        return get(`/api/get-sheet/${encodeURIComponent(sheetUuid)}`);
    },
    getSheetPdf(sheetUuid) {
        return getBinary(`/pdf/${encodeURIComponent(sheetUuid)}.pdf`);
    },

    // POST
    login(username, password) {
        return post("/api/auth/login", { username, password });
    },
    logout() {
        return post("/api/auth/logout", {});
    },
    saveProfilePhoto(image) {
        return post("/api/profile/photo", { image });
    },
    updateProfileEmail(email) {
        return post("/api/profile/email", { email });
    },
    changeProfilePassword(currentPassword, newPassword) {
        return post("/api/profile/password", {
            current_password: currentPassword,
            new_password: newPassword
        });
    },
    createSheet(data) {
        return post("/api/create-sheet", data);
    },
    createCalendarEvent(data) {
        return post("/api/events", data);
    },
    saveSheet(uuid, html, pdfHtml, headerData = null, baseRevision = null, tabId = null) {
        return post("/api/save-sheet", {
            uuid,
            html,
            pdfHtml,
            datosCabecera: headerData,
            baseRevision,
            tabId
        });
    },
    updateSheetMetadata(uuid, headerData) {
        return post("/api/update-sheet-metadata", {
            uuid,
            headerData
        });
    },
    eliminateSheet(uuid) {
        return post("/api/delete-sheet", {
            uuid
        })
    },
    savePhoto(brand, model, name, image, overwrite = false) {
        return post("/api/save-photo", {
            brand,
            model,
            name,
            image,
            overwrite
        });
    },
    createAlbumFolder(type, brand, name, overwrite = false) {
        return post("/api/create-album-folder", {
            type,
            brand,
            name,
            overwrite
        });
    },
    eliminateImage(id) {
        return post("/api/delete-image", {
            id
        })
    }, 
    createDatabaseRecord(table, data) {
        return post("/api/database/record", {
            table,
            data
        });
    },

    // PUT
    saveCover(type, brand, model, image) {
        return put("/api/save-cover", {
            tipo: type,
            marca: brand,
            modelo: model,
            imagen: image
        })
    },
    renameAlbumItem(type, brand, model, imageId, newName, overwrite = false) {
        return put("/api/rename-album-item", {
            type,
            brand,
            model,
            imageId,
            newName,
            overwrite
        });
    },
    updateDatabaseRecord(table, pkCol, pkValue, data) {
        return put("/api/database/record", {
            table,
            pkCol,
            pkValue,
            data
        });
    },
    updateCalendarEvent(uuid, data) {
        return put("/api/events", { ...data, uuid });
    },

    // DELETE
    eliminateCover(type, brand, model) {
        return del("/api/delete-cover", {
            tipo: type,
            marca: brand,
            modelo: model
        })
    }, 
    eliminateAlbumFolder(type, brand, model) {
        return del("/api/delete-album-folder", {
            type,
            brand,
            model
        });
    },
    deleteDatabaseRecord(table, pkCol, pkValue) {
        return del("/api/database/record", {
            table,
            pkCol,
            pkValue
        });
    },
    deleteCalendarEvent(uuid) {
        return del("/api/events", { uuid });
    },
    deleteProfilePhoto() {
        return del("/api/profile/photo", {});
    },

    getSheetState(uuid) {
        return get(`/api/get-sheet-state/${encodeURIComponent(uuid)}`);
    },
    getSheetContent(uuid) {
        return get(`/api/get-sheet-content/${encodeURIComponent(uuid)}`);
    },
    joinSheetPresence(uuid, tabId, field = null, typing = []) {
        return post("/api/sheet-presence/join", { uuid, tabId, field, typing });
    },
    // keepalive permite enviar la salida al cerrar la pestaña
    leaveSheetPresence(uuid, tabId) {
        return fetch("/api/sheet-presence/leave", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ uuid, tabId }),
            keepalive: true
        });
    }
};

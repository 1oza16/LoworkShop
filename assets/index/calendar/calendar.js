let calendarInstance = null;

function Calendar() {
    let root = null;
    let controller = null;
    let eventTrigger = null;
    let dayEventsTrigger = null;
    let dayEvents = [];
    let currentBreakpoint = null;
    let workers = [];
    let sheets = [];
    let eventDetails = null;

    //#region Mount

    async function mount(viewRoot) {
        root = viewRoot;
        root.classList.add("calendar-page");
        controller = new AbortController();
        currentBreakpoint = getCalendarBreakpoint(window.innerWidth);

        const calendarElement = root.querySelector("#calendar-view");
        const eventOverlay = root.querySelector("#overlay-calendar-event");
        const eventDetailsOverlay = root.querySelector(
            "#overlay-calendar-event-details"
        );
        const dayEventsOverlay = root.querySelector(
            "#overlay-calendar-day-events"
        );
        const eventForm = root.querySelector("#calendar-event-form");
        const allDayCheckbox = root.querySelector("#calendar-event-all-day");
        let touchStart = null;

        root.addEventListener("click", (event) => {
            const dayEventsCancel = event.target.closest(
                "#overlay-calendar-day-events .btn-cancel"
            );
            if (event.target === dayEventsOverlay || dayEventsCancel) {
                closeDayEvents(dayEventsTrigger);
                return;
            }

            const eventDetailsCancel = event.target.closest(
                "#overlay-calendar-event-details .btn-cancel"
            );
            if (
                event.target === eventDetailsOverlay
                || eventDetailsCancel
            ) {
                closeEventInfo(eventTrigger);
                return;
            }

            const eventCancel = event.target.closest(
                "#overlay-calendar-event .btn-cancel"
            );
            if (event.target === eventOverlay || eventCancel) {
                closeEventDetails(eventTrigger);
            }
        }, { signal: controller.signal });

        root.addEventListener("keydown", (event) => {
            if (
                event.key === "Escape"
                && dayEventsOverlay.classList.contains("visible")
            ) {
                closeDayEvents(dayEventsTrigger);
            } else if (
                event.key === "Escape"
                && eventDetailsOverlay.classList.contains("visible")
            ) {
                closeEventInfo(eventTrigger);
            } else if (
                event.key === "Escape"
                && eventOverlay.classList.contains("visible")
            ) {
                closeEventDetails(eventTrigger);
            }
        }, { signal: controller.signal });

        root.querySelector("#calendar-day-events-list").addEventListener(
            "click",
            openEventFromDayList,
            { signal: controller.signal }
        );

        calendarElement.addEventListener("touchstart", (event) => {
            if (
                currentBreakpoint === "desktop" ||
                event.touches.length !== 1 ||
                !(event.target instanceof Element) ||
                event.target.closest(".fc-toolbar, .fc-event, .fc-button, .fc-more-link")
            ) {
                touchStart = null;
                return;
            }

            const touch = event.touches[0];
            touchStart = { x: touch.clientX, y: touch.clientY };
        }, { passive: true, signal: controller.signal });

        calendarElement.addEventListener("touchend", (event) => {
            if (!touchStart)
                return;

            const touch = event.changedTouches[0];
            const deltaX = touch.clientX - touchStart.x;
            const deltaY = touch.clientY - touchStart.y;
            touchStart = null;

            if (Math.abs(deltaX) < 50 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25)
                return;

            if (deltaX < 0)
                calendarInstance.prev();
            else
                calendarInstance.next();
        }, { passive: true, signal: controller.signal });

        calendarElement.addEventListener("touchcancel", () => {
            touchStart = null;
        }, { signal: controller.signal });

        allDayCheckbox.addEventListener("change", () => {
            setEventDateInputTypes(eventForm, allDayCheckbox.checked);
        }, { signal: controller.signal });

        root.querySelector("#calendar-event-type").addEventListener("change", (event) => {
            root.querySelector("#calendar-event-workers-group").hidden =
                event.target.value !== "shared";
        }, { signal: controller.signal });

        root.querySelector("#calendar-event-sheet").addEventListener(
            "change",
            updateOpenSheetButton,
            { signal: controller.signal }
        );
        root.querySelector("#calendar-event-open-sheet").addEventListener(
            "click",
            openLinkedSheet,
            { signal: controller.signal }
        );
        root.querySelector("#calendar-event-details-edit").addEventListener(
            "click",
            openEventDetailsEditor,
            { signal: controller.signal }
        );
        root.querySelector(
            "#calendar-event-details-open-sheet"
        ).addEventListener(
            "click",
            openEventDetailsSheet,
            { signal: controller.signal }
        );

        eventForm.addEventListener("submit", saveCalendarEvent, {
            signal: controller.signal
        });
        root.querySelector("#calendar-event-delete").addEventListener(
            "click",
            deleteCalendarEvent,
            { signal: controller.signal }
        );

        await loadCalendarOptions();

        calendarInstance = new FullCalendar.Calendar(calendarElement, {
            locale: "es",
            timeZone: "Europe/Madrid",
            initialView: getCalendarViewForBreakpoint(currentBreakpoint),
            views: {
                timeGridWeek: {
                    dayHeaderFormat: {
                        weekday: "short",
                        day: "numeric"
                    }
                }
            },
            headerToolbar: {
                left: "prev,next today",
                center: "title",
                right: "addEventButton timeGridDay,timeGridWeek,dayGridMonth"
            },
            customButtons: {
                addEventButton: {
                    text: "Añadir evento",
                    click: () => openNewCalendarEvent()
                }
            },
            buttonText: {
                today: "Hoy",
                month: "Mes",
                week: "Semana",
                day: "Día"
            },
            dayMaxEvents: true,
            moreLinkClick: (info) => {
                openDayEvents(info);
                return "preventDefault";
            },
            selectable: true,
            selectMirror: true,
            events: async (fetchInfo) => {
                try {
                    return await API.getCalendarEvents(
                        getCalendarWallTime(fetchInfo.startStr),
                        getCalendarWallTime(fetchInfo.endStr),
                        controller.signal
                    );
                } catch (error) {
                    console.error("Error cargando eventos del calendario:", error);
                    toast(
                        error.message || "No se pudieron cargar los eventos.",
                        true
                    );
                    throw error;
                }
            },
            eventClassNames: (info) => [
                `calendar-event-${info.event.extendedProps.event_type}`
            ],
            eventContent: (info) => {
                const content = document.createElement("span");
                content.className = "calendar-event-content";
                if (info.event.allDay) {
                    content.classList.add("calendar-event-all-day-content");
                }

                const time = document.createElement("span");
                time.className = "calendar-event-time";
                time.textContent = info.event.allDay ? "" : info.timeText;

                const title = document.createElement("span");
                title.className = "calendar-event-title";
                title.textContent = info.event.title;

                content.append(time, title);
                return { domNodes: [content] };
            },
            dateClick: (info) => {
                openNewCalendarEvent(
                    info.date,
                    info.allDay,
                    info.allDay ? null : new Date(info.date.getTime() + 3600000)
                );
            },
            select: (info) => {
                const visibleEnd = info.allDay
                    ? new Date(info.end.getTime() - 86400000)
                    : info.end;
                openNewCalendarEvent(info.start, info.allDay, visibleEnd);
                calendarInstance.unselect();
            },
            eventClick: (info) => {
                info.jsEvent.preventDefault();
                eventTrigger = info.el;
                openCalendarEventDetails(info.event);
            },
            eventDrop: (info) => persistCalendarEventChange(info),
            eventResize: (info) => persistCalendarEventChange(info)
        });

        calendarInstance.render();

        API.subscribe(
            "calendar",
            () => calendarInstance?.refetchEvents(),
            controller.signal
        );

        window.addEventListener("resize", () => {
            const nextBreakpoint = getCalendarBreakpoint(window.innerWidth);
            if (nextBreakpoint === currentBreakpoint)
                return;

            currentBreakpoint = nextBreakpoint;
            calendarInstance.changeView(
                getCalendarViewForBreakpoint(currentBreakpoint),
                calendarInstance.getDate()
            );
        }, { signal: controller.signal });
    }

    //#endregion

    //#region Options

    async function loadCalendarOptions() {
        if (API.hasPermission("database.manage")) {
            try {
                workers = await API.getCalendarWorkers();
            } catch (error) {
                console.error("Error cargando trabajadores del calendario:", error);
                toast(error.message || "No se pudieron cargar los trabajadores.", true);
            }
        }

        try {
            const [result, sheetsResponse] = await Promise.all([
                API.getDatabaseRecords("sheets"),
                API.listSheets()
            ]);
            sheets = result.records || [];
            const sheetImages = new Map(
                (sheetsResponse.hojas || []).map(sheet => [
                    sheet.uuid,
                    sheet.imageId
                ])
            );
            sheets.forEach(sheet => {
                sheet.imageId = sheetImages.get(sheet.uuid);
            });
        } catch (error) {
            console.error("Error cargando fichas del calendario:", error);
            toast(error.message || "No se pudieron cargar las fichas.", true);
        }

        populateCalendarOptions();
    }

    function populateCalendarOptions() {
        const workerSelect = root.querySelector("#calendar-event-workers");
        setDataSelectorOptions(
            workerSelect,
            workers,
            {
                valueKey: "uuid",
                labelKey: "name",
                getImage: worker =>
                    worker.profile_photo || "img/icons/user.png",
                title: "Trabajadores asignados",
                searchPlaceholder: "Buscar trabajador..."
            }
        );

        setDataSelectorOptions(
            root.querySelector("#calendar-event-sheet"),
            sheets,
            {
                valueKey: "uuid",
                getLabel: getCalendarSheetLabel,
                getDescription: getCalendarSheetDescription,
                getImage: sheet => sheet.imageId
                    ? API.getImage(sheet.imageId)
                    : "img/icons/camara.png",
                getSearchText: sheet =>
                    `${getCalendarSheetLabel(sheet)} ${
                        getCalendarSheetDescription(sheet).join(" ")
                    }`,
                includePlaceholder: true,
                placeholder: "Sin ficha vinculada",
                title: "Seleccionar ficha",
                searchPlaceholder: "Buscar ficha..."
            }
        );
        updateOpenSheetButton();
    }

    function getCalendarSheetDescription(sheet) {
        const { plate, date, brand, model } = getSheetNameParts(sheet);
        return [
            `Matrícula: ${plate}`,
            `Fecha: ${date}`,
            `Marca: ${brand}`,
            `Modelo: ${model}`
        ];
    }

    function getCalendarSheetLabel(sheet) {
        return getSheetTitle(sheet);
    }

    //#endregion

    //#region Event Modals

    function openNewCalendarEvent(
        start = getCalendarDefaultStart(),
        allDay = false,
        end = null
    ) {
        const isManager = API.hasPermission("database.manage");
        const startValue = formatCalendarDate(start, allDay);
        eventTrigger = null;
        const form = root.querySelector("#calendar-event-form");
        form.reset();
        setDataSelectorValue(
            root.querySelector("#calendar-event-workers"),
            []
        );
        delete form.dataset.eventUuid;
        const eventType = root.querySelector("#calendar-event-type");
        eventType.disabled = false;
        eventType.value = isManager ? "global" : "private";
        syncDataSelector(eventType);
        eventTypeGroup().hidden = !isManager;
        root.querySelector("#calendar-event-title").value = "";
        root.querySelector("#calendar-event-description").value = "";
        root.querySelector("#calendar-event-all-day").checked = allDay;
        setEventDateInputTypes(form, allDay);
        root.querySelector("#calendar-event-start").value = startValue;
        root.querySelector("#calendar-event-end").value = end
            ? formatCalendarDate(end, allDay)
            : allDay
                ? startValue
                : formatCalendarDate(new Date(start.getTime() + 3600000), false);
        root.querySelector("#calendar-event-workers-group").hidden =
            !isManager || eventType.value !== "shared";
        root.querySelector("#calendar-event-workers").disabled = false;
        setDataSelectorValue(
            root.querySelector("#calendar-event-sheet"),
            ""
        );
        updateOpenSheetButton();
        setCalendarFormEditable(true, false);
        openCalendarModal("NUEVO EVENTO");
    }

    function openCalendarDetailsModal() {
        root.querySelector("#overlay-calendar-event-details").classList.add(
            "visible"
        );
        const editButton = root.querySelector("#calendar-event-details-edit");
        if (!isMobileTouchDevice() && !editButton.hidden) {
            editButton.focus();
        } else if (!isMobileTouchDevice()) {
            root.querySelector("#calendar-event-details-close").focus();
        }
    }

    function eventTypeGroup() {
        return root.querySelector("#calendar-event-type-group");
    }

    function getCalendarDefaultStart() {
        const start = calendarInstance.getDate();
        start.setUTCHours(9, 0, 0, 0);
        return start;
    }

    function openCalendarEventDetails(event) {
        eventDetails = event;
        const details = event.extendedProps;
        const allDay = event.allDay;
        const displayEnd = event.end
            ? allDay
                ? new Date(event.end.getTime() - 86400000)
                : event.end
            : event.start;

        root.querySelector("#calendar-event-details-title").textContent =
            event.title;
        root.querySelector("#calendar-event-details-type").textContent =
            getCalendarEventTypeLabel(details.event_type);
        root.querySelector("#calendar-event-details-duration").textContent =
            getCalendarEventDurationLabel(event.start, displayEnd, allDay);
        root.querySelector("#calendar-event-details-workers").textContent =
            getCalendarAssignedWorkersLabel(details);
        root.querySelector("#calendar-event-details-workers-row").hidden =
            details.event_type !== "shared";
        root.querySelector("#calendar-event-details-sheet").textContent =
            getCalendarEventSheetLabel(details);
        const linkedSheet = getCalendarLinkedSheet(details.sheet_uuid);
        root.querySelector(
            "#calendar-event-details-open-sheet"
        ).disabled = !linkedSheet;
        root.querySelector(
            "#calendar-event-details-description"
        ).textContent = details.description || "Sin descripción";

        const editButton = root.querySelector("#calendar-event-details-edit");
        editButton.hidden = details.canEdit !== true;
        openCalendarDetailsModal();
    }

    function closeEventInfo(trigger, restoreFocus = true) {
        closeModal("calendar-event-details");
        eventDetails = null;
        if (restoreFocus)
            trigger?.focus();
    }

    function getCalendarAssignedWorkersLabel(details) {
        if (!details.user_uuids?.length)
            return "Sin trabajadores asignados";

        return details.user_uuids.map((uuid) => {
            const worker = workers.find((item) => item.uuid === uuid);
            return details.user_names?.[uuid] || worker?.name;
        }).filter(Boolean).join(", ") || "Sin trabajadores asignados";
    }

    function getCalendarEventSheetLabel(details) {
        const sheet = getCalendarLinkedSheet(details.sheet_uuid);
        if (sheet)
            return getCalendarSheetLabel(sheet);
        return "Sin ficha vinculada";
    }

    function getCalendarLinkedSheet(uuid) {
        return sheets.find((item) => item.uuid === uuid);
    }

    function openCalendarEventEditor(event) {
        const details = event.extendedProps;
        if (details.canEdit !== true)
            return;

        const form = root.querySelector("#calendar-event-form");
        form.dataset.eventUuid = event.id;
        const eventType = root.querySelector("#calendar-event-type");
        const allDay = event.allDay;

        root.querySelector("#calendar-event-all-day").checked = allDay;
        setEventDateInputTypes(form, allDay);
        root.querySelector("#calendar-event-title").value = event.title;
        root.querySelector("#calendar-event-description").value =
            details.description || "";
        eventType.value = details.event_type;
        eventType.disabled = !API.hasPermission("database.manage");
        syncDataSelector(eventType);
        eventTypeGroup().hidden = false;
        root.querySelector("#calendar-event-start").value =
            formatCalendarDate(event.start, allDay);
        const displayEnd = event.end
            ? allDay
                ? new Date(event.end.getTime() - 86400000)
                : event.end
            : event.start;
        root.querySelector("#calendar-event-end").value =
            formatCalendarDate(displayEnd, allDay);
        const workerSelect = root.querySelector("#calendar-event-workers");
        const assignedUsers = new Set(details.user_uuids || []);
        setDataSelectorValue(
            workerSelect,
            [...assignedUsers]
        );
        workerSelect.disabled = false;
        root.querySelector("#calendar-event-workers-group").hidden =
            details.event_type !== "shared"
            || !API.hasPermission("database.manage");

        setDataSelectorValue(
            root.querySelector("#calendar-event-sheet"),
            details.sheet_uuid || ""
        );
        updateOpenSheetButton();
        root.querySelector("#calendar-event-heading").textContent =
            details.event_type === "private" ? "Evento privado" : "Evento";
        setCalendarFormEditable(true, true);
        openCalendarModal("EDITAR EVENTO");
    }

    function openEventDetailsEditor() {
        const selectedEvent = eventDetails;
        if (!selectedEvent)
            return;

        closeEventInfo(null, false);
        openCalendarEventEditor(selectedEvent);
    }

    function openEventDetailsSheet() {
        if (!eventDetails)
            return;

        const linkedSheet = getCalendarLinkedSheet(
            eventDetails.extendedProps.sheet_uuid
        );
        if (!linkedSheet)
            return;

        openLinkedSheetByUuid(linkedSheet.uuid);
    }

    function openDayEvents(info) {
        dayEventsTrigger = info.jsEvent?.currentTarget || null;
        dayEvents = [...new Map(
            info.allSegs
                .map((segment) => segment.event)
                .filter(Boolean)
                .map((event) => [event.id, event])
        ).values()];

        const dateFormatter = new Intl.DateTimeFormat("es-ES", {
            weekday: "long",
            day: "numeric",
            month: "long"
        });
        root.querySelector("#calendar-day-events-heading").textContent =
            dateFormatter.format(info.date);

        const list = root.querySelector("#calendar-day-events-list");
        list.replaceChildren();
        dayEvents.forEach((event) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = [
                "calendar-day-event",
                `calendar-day-event-${event.extendedProps.event_type}`
            ].join(" ");
            button.dataset.calendarEventId = event.id;

            const title = document.createElement("span");
            title.className = "calendar-day-event-title";
            title.textContent = event.title;

            const time = document.createElement("span");
            time.className = "calendar-day-event-time";
            time.textContent = getCalendarEventTimeLabel(event);

            button.append(title, time);
            list.appendChild(button);
        });

        openModal("calendar-day-events");
        root.querySelector(".calendar-day-event")?.focus();
    }

    function openEventFromDayList(event) {
        const button = event.target.closest("[data-calendar-event-id]");
        if (!button)
            return;

        const selectedEvent = dayEvents.find(
            (item) => item.id === button.dataset.calendarEventId
        );
        if (!selectedEvent)
            return;

        eventTrigger = dayEventsTrigger;
        closeDayEvents(null, false);
        openCalendarEventDetails(selectedEvent);
    }

    function closeDayEvents(trigger, restoreFocus = true) {
        closeModal("calendar-day-events");
        dayEvents = [];
        if (restoreFocus)
            trigger?.focus();
    }

    //#endregion

    //#region Event Actions

    function setCalendarFormEditable(editable, existingEvent) {
        [
            "#calendar-event-title",
            "#calendar-event-start",
            "#calendar-event-end",
            "#calendar-event-all-day",
            "#calendar-event-sheet",
            "#calendar-event-description"
        ].forEach((selector) => {
            root.querySelector(selector).disabled = !editable;
        });
        root.querySelector("#calendar-event-save").hidden = !editable;
        root.querySelector("#calendar-event-delete").hidden =
            !editable || !existingEvent;
    }

    function updateOpenSheetButton() {
        const selectedUuid = root.querySelector("#calendar-event-sheet").value;
        const sheet = sheets.find((item) => item.uuid === selectedUuid);
        root.querySelector("#calendar-event-open-sheet").disabled =
            !sheet;
    }

    function openLinkedSheet() {
        const selectedUuid = root.querySelector("#calendar-event-sheet").value;
        openLinkedSheetByUuid(selectedUuid);
    }

    function openLinkedSheetByUuid(selectedUuid) {
        const sheet = getCalendarLinkedSheet(selectedUuid);
        if (!sheet) {
            toast("No se encontró la ficha vinculada.", true);
            return;
        }
        openSheet(sheet.uuid);
    }

    function openCalendarModal(heading) {
        root.querySelector("#calendar-event-heading").textContent = heading;
        root.querySelector("#overlay-calendar-event").classList.add("visible");
        if (!isMobileTouchDevice()) {
            root.querySelector("#calendar-event-title").focus();
        }
    }

    async function saveCalendarEvent(event) {
        event.preventDefault();
        const eventData = readCalendarForm();
        const eventUuid = root.querySelector("#calendar-event-form").dataset.eventUuid;

        try {
            if (eventUuid) {
                await API.updateCalendarEvent(eventUuid, eventData);
                toast("Evento actualizado.");
            } else {
                await API.createCalendarEvent(eventData);
                toast("Evento creado.");
            }
            closeEventDetails(eventTrigger);
            calendarInstance.refetchEvents();
        } catch (error) {
            console.error("Error guardando el evento:", error);
            toast(error.message || "No se pudo guardar el evento.", true);
        }
    }

    async function deleteCalendarEvent() {
        const form = root.querySelector("#calendar-event-form");
        const eventUuid = form.dataset.eventUuid;
        if (!eventUuid || !await showConfirmation(
            "Eliminar evento",
            "¿Seguro que deseas eliminar este evento?"
        )) {
            return;
        }

        try {
            await API.deleteCalendarEvent(eventUuid);
            toast("Evento eliminado.");
            closeEventDetails(eventTrigger);
            calendarInstance.refetchEvents();
        } catch (error) {
            console.error("Error eliminando el evento:", error);
            toast(error.message || "No se pudo eliminar el evento.", true);
        }
    }

    function readCalendarForm() {
        const allDay = root.querySelector("#calendar-event-all-day").checked;
        const start = root.querySelector("#calendar-event-start").value;
        const end = root.querySelector("#calendar-event-end").value;
        const eventType = root.querySelector("#calendar-event-type").value;
        const userUuids = eventType === "shared"
            ? [...root.querySelector("#calendar-event-workers").selectedOptions]
                .map((option) => option.value)
            : [];
        return {
            title: root.querySelector("#calendar-event-title").value,
            description: root.querySelector("#calendar-event-description").value,
            start: allDay ? start : `${start}:00`,
            end: allDay
                ? formatCalendarDate(
                    new Date(`${end}T00:00:00Z`),
                    true,
                    1
                )
                : `${end}:00`,
            allDay,
            event_type: eventType,
            user_uuids: userUuids,
            sheet_uuid: root.querySelector("#calendar-event-sheet").value || null
        };
    }

    async function persistCalendarEventChange(info) {
        const event = info.event;
        const details = event.extendedProps;
        try {
            await API.updateCalendarEvent(event.id, {
                title: event.title,
                description: details.description || "",
                start: formatCalendarDate(event.start, event.allDay),
                end: formatCalendarDate(
                    event.end || new Date(
                        event.start.getTime() + (event.allDay ? 86400000 : 3600000)
                    ),
                    event.allDay
                ),
                allDay: event.allDay,
                event_type: details.event_type,
                user_uuids: details.user_uuids || [],
                sheet_uuid: details.sheet_uuid || null
            });
        } catch (error) {
            console.error("Error moviendo el evento:", error);
            toast(error.message || "No se pudo cambiar el evento.", true);
            info.revert();
        }
    }

    //#endregion

    //#region Lifecycle

    function unmount() {
        controller?.abort();
        calendarInstance?.destroy();
        root?.classList.remove("calendar-page");

        calendarInstance = null;
        controller = null;
        eventTrigger = null;
        dayEventsTrigger = null;
        dayEvents = [];
        currentBreakpoint = null;
        workers = [];
        sheets = [];
        eventDetails = null;
        root = null;
    }

    return {
        mount,
        unmount
    };
}

//#endregion

//#region Date Helpers

function getCalendarBreakpoint(width) {
    if (width <= 520)
        return "mobile";
    if (width <= 767)
        return "tablet";
    return "desktop";
}

function getCalendarViewForBreakpoint(breakpoint) {
    if (breakpoint === "tablet")
        return "timeGridWeek";
    return "dayGridMonth";
}

function setEventDateInputTypes(form, allDay) {
    ["#calendar-event-start", "#calendar-event-end"].forEach((selector) => {
        const input = form.querySelector(selector);
        const value = input.value;
        input.type = allDay ? "date" : "datetime-local";
        input.value = allDay
            ? value.slice(0, 10)
            : value.length === 10
                ? `${value}T09:00`
                : value;
    });
}

function formatCalendarDate(value, allDay, dayOffset = 0) {
    if (!(value instanceof Date))
        return value;

    const date = new Date(value.getTime() + dayOffset * 86400000);
    const parts = [
        String(date.getUTCFullYear()).padStart(4, "0"),
        String(date.getUTCMonth() + 1).padStart(2, "0"),
        String(date.getUTCDate()).padStart(2, "0")
    ];
    const datePart = parts.join("-");
    if (allDay)
        return datePart;

    return `${datePart}T${String(date.getUTCHours()).padStart(2, "0")}:${
        String(date.getUTCMinutes()).padStart(2, "0")}:${
        String(date.getUTCSeconds()).padStart(2, "0")}`;
}

function getCalendarWallTime(value) {
    return value.replace(/(?:Z|[+-]\d{2}:\d{2})$/, "");
}

function getCalendarEventTimeLabel(event) {
    if (event.allDay)
        return "Todo el día";

    const timeFormatter = new Intl.DateTimeFormat("es-ES", {
        hour: "2-digit",
        minute: "2-digit"
    });
    if (!event.start)
        return "Hora no definida";
    if (!event.end)
        return timeFormatter.format(event.start);
    return `${timeFormatter.format(event.start)} – ${timeFormatter.format(event.end)}`;
}

function getCalendarEventTypeLabel(eventType) {
    return {
        global: "Global",
        shared: "Personalizado",
        private: "Privado"
    }[eventType] || "Sin tipo";
}

function formatCalendarEventDateLabel(value, allDay, includeYear = true) {
    const date = value instanceof Date ? value : new Date(value);
    return new Intl.DateTimeFormat("es-ES", {
        day: "numeric",
        month: "long",
        ...(includeYear ? { year: "numeric" } : {}),
        timeZone: allDay ? "UTC" : "Europe/Madrid"
    }).format(date);
}

function getCalendarEventDurationLabel(start, end, allDay) {
    const startDateLabel = formatCalendarEventDateLabel(start, allDay);
    const endDateLabel = formatCalendarEventDateLabel(end, allDay);

    if (!allDay) {
        const timeFormatter = new Intl.DateTimeFormat("es-ES", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Europe/Madrid"
        });
        const startTime = timeFormatter.format(start);
        const endTime = timeFormatter.format(end);

        if (startDateLabel === endDateLabel)
            return `${startDateLabel} de ${startTime} a ${endTime}`;

        return `Del ${startDateLabel} a las ${startTime} al ${endDateLabel} a las ${endTime}`;
    }

    if (startDateLabel === endDateLabel)
        return `Todo el día del ${startDateLabel}`;

    const startYear = new Intl.DateTimeFormat("es-ES", {
        year: "numeric",
        timeZone: "UTC"
    }).format(start);
    const endYear = new Intl.DateTimeFormat("es-ES", {
        year: "numeric",
        timeZone: "UTC"
    }).format(end);

    if (startYear === endYear) {
        const startWithoutYear = formatCalendarEventDateLabel(
            start,
            true,
            false
        );
        const endWithoutYear = formatCalendarEventDateLabel(
            end,
            true,
            false
        );
        return `Del ${startWithoutYear} al ${endWithoutYear} de ${startYear}`;
    }

    return `Del ${startDateLabel} al ${endDateLabel}`;
}

function closeEventDetails(trigger) {
    closeModal("calendar-event");
    const form = document.getElementById("calendar-event-form");
    delete form.dataset.eventUuid;
    trigger?.focus();
}

//#endregion
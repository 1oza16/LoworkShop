const views = {
    home: () => Home(),
    sheets: () => Sheets(),
    album: () => Album(),
    calendar: () => Calendar(),
    statistics: () => Statistics(),
    database: () => Database(),
    settings: () => Settings()
};

let actualView = null;
let navigationId = 0;
const main = document.getElementById("mainContent");

// Menu lateral
function toggleSidebar() {
    const sidebar = document.getElementById("sidebar");
    const menuButton = document.getElementById("menu-toggle-button");

    sidebar.classList.toggle("collapsed");
    menuButton.classList.toggle("collapsed");
}

function closeSidebar() {
    document.getElementById("sidebar").classList.add("collapsed");
    document.getElementById("menu-toggle-button").classList.add("collapsed");
}

// Las vistas (FullCalendar, Chart.js) recalculan su tamaño con resize al terminar la animación
document.getElementById("sidebar").addEventListener("transitionend", event => {
    if (event.propertyName === "flex-basis")
        window.dispatchEvent(new Event("resize"));
});

async function changeView(nameView) {
    if (!API.hasPermission(`view.${nameView}`)) {
        toast("No tienes permiso para acceder a esta vista.", true);
        return;
    }

    ++navigationId
    const currentNavigation = navigationId;

    if (window.matchMedia("(max-width: 767px)").matches) {
        closeSidebar();
    }
    
    openSpinner(true);

    try {
        if (actualView) {
            actualView.unmount();
            actualView = null;
        }

        const html = await API.loadView(nameView);

        if (currentNavigation !== navigationId)
            return;

        main.innerHTML = html;
        const createView = views[nameView];

        if (!createView)
            throw new Error(`Vista no registrada: ${nameView}`);

        const controller = createView();
        actualView = controller;
        await controller.mount(main);

        if (currentNavigation !== navigationId)
            return;

        const btn = document.getElementById(nameView);

        document.querySelector(".active")?.classList.remove("active");
        document.getElementById("status-heading").textContent = btn.querySelector("span").textContent;
        btn.classList.add("active");

    } catch (error) {
        console.error(error);

        document.querySelector(".active")?.classList.remove("active");;
        document.getElementById("status-heading").textContent = "Error";

        if (currentNavigation === navigationId) {
            main.innerHTML = `
                <div>
                    Error al cargar la vista.
                </div>
            `;
        }

    } finally {
        closeSpinner();
    }
}

async function logout() {
    const button = document.getElementById("logout");
    button.disabled = true;
    try {
        await API.logout();
        window.location.replace("/login.html");
    } catch (error) {
        console.error("Error cerrando sesión:", error);
        toast(error.message || "No se pudo cerrar la sesión.", true);
        button.disabled = false;
    }
}

document.addEventListener("dropdownAction", event => {
    if (event.detail.action === "logout") {
        logout();
    }
});

document.addEventListener("DOMContentLoaded", async () => {
    if (window.matchMedia("(max-width: 767px)").matches) {
        closeSidebar();
    }

    try {
        const session = await API.getSession();
        if (!session.authenticated) {
            window.location.replace("/login.html");
            return;
        }
        API.setPermissions(session.user.permissions);
        document.querySelectorAll(".sidebar-views > button").forEach(button => {
            if (!API.hasPermission(`view.${button.id}`)) {
                button.remove();
            }
        });

        ["current-user-avatar", "sidebar-user-avatar"].forEach(id => {
            const avatar = document.getElementById(id);
            avatar.addEventListener("error", () => {
                avatar.src = "img/icons/user.png";
            }, { once: true });
            avatar.src = session.user.profile_photo || "img/icons/user.png";
        });
        document.getElementById("current-user").textContent =
            session.user.name;
        document.getElementById("sidebar-user-name").textContent =
            session.user.name;
        document.getElementById("sidebar-user-role").textContent =
            capitalize(session.user.user_type);
    } catch (error) {
        console.error("Error cargando la sesión:", error);
        document.getElementById("status-heading").textContent =
            "Error de sesión";
        return;
    }

    await changeView("calendar");
});

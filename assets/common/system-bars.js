const SYSTEM_BARS_PREFIX = "LOWORKSHOP_THEME:";
let lastSystemBarsMessage = "";

function rgbToHex(red, green, blue) {
    return "#" + [red, green, blue]
        .map(value => Math.round(value).toString(16).padStart(2, "0"))
        .join("");
}

function getVisibleBarColor(y) {
    const x = Math.floor(window.innerWidth / 2);
    let element = document.elementFromPoint(x, y);

    while (element) {
        const match = getComputedStyle(element).backgroundColor.match(/rgba?\(([^)]+)\)/);
        if (match) {
            const [red, green, blue, alpha = 1] = match[1].split(",").map(parseFloat);
            if (alpha >= 0.5) {
                return rgbToHex(red, green, blue);
            }
        }
        element = element.parentElement;
    }

    return "#ffffff";
}

function syncSystemBars() {
    const message = SYSTEM_BARS_PREFIX + JSON.stringify({
        top: getVisibleBarColor(1),
        bottom: getVisibleBarColor(window.innerHeight - 1)
    });

    if (message !== lastSystemBarsMessage) {
        lastSystemBarsMessage = message;
        console.log(message);
    }
}

let systemBarsFrame = null;

function scheduleSystemBarsSync() {
    if (systemBarsFrame !== null) return;
    systemBarsFrame = requestAnimationFrame(() => {
        systemBarsFrame = null;
        syncSystemBars();
    });
}

if (isAndroidWebView()) {
    new MutationObserver(scheduleSystemBarsSync).observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true
    });
    window.addEventListener("resize", scheduleSystemBarsSync);
    window.addEventListener("scroll", scheduleSystemBarsSync, true);
    document.addEventListener("transitionend", scheduleSystemBarsSync);
    syncSystemBars();
}

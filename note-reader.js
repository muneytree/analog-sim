const canvas = document.getElementById("sim");
const reader = document.getElementById("note-reader");
const title = document.getElementById("note-title");
const original = document.getElementById("note-original");
const closeButton = document.getElementById("note-close");
const frame = document.getElementById("note-frame");
const divider = document.getElementById("note-divider");
const stacked = matchMedia("(max-width: 720px)");

function setOrientation() {
    divider.setAttribute("aria-orientation", stacked.matches ? "horizontal" : "vertical");
}
stacked.addEventListener("change", setOrientation);
setOrientation();

function resize(percent) {
    const share = Math.round(Math.min(66, Math.max(25, percent)));
    document.body.style.setProperty("--reader-share", share + "%");
    divider.setAttribute("aria-valuenow", String(share));
}

divider.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    divider.setPointerCapture(event.pointerId);
    divider.classList.add("resizing");
});
divider.addEventListener("pointermove", event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const fraction = stacked.matches ? event.clientY / innerHeight : event.clientX / innerWidth;
    resize(100 * (1 - fraction));
});
divider.addEventListener("lostpointercapture", () => divider.classList.remove("resizing"));
divider.addEventListener("keydown", event => {
    const more = stacked.matches ? "ArrowUp" : "ArrowLeft";
    const less = stacked.matches ? "ArrowDown" : "ArrowRight";
    if (event.key === more || event.key === less) {
        event.preventDefault();
        resize(Number(divider.getAttribute("aria-valuenow")) + (event.key === more ? 3 : -3));
    }
});

function close() {
    if (reader.hidden) return;
    reader.hidden = divider.hidden = true;
    frame.removeAttribute("src");
    original.removeAttribute("href");
    canvas.focus({ preventScroll: true });
}

closeButton.addEventListener("click", close);
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && (reader.contains(event.target) || event.target === divider)) {
        event.preventDefault();
        close();
    }
});

globalThis.analogSimNoteReader = {
    open(address, name) {
        title.textContent = name;
        frame.title = name + " PDF";
        original.href = address;
        // On a laptop the thumbnail sidebar can consume half of the paper pane.
        const paper = address + "#navpanes=0&view=FitH";
        if (frame.getAttribute("src") !== paper) frame.src = paper;
        reader.hidden = divider.hidden = false;
        closeButton.focus({ preventScroll: true });
    },
    close,
};

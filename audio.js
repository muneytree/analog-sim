// Rust advances every jack and scope. The worklet's read count tells it how
// many samples the device needs, including when speaker monitoring is muted.
const processor = new URL("./sim-worklet.js", import.meta.url);
const build = new URL(import.meta.url).searchParams.get("build");
if (build) processor.searchParams.set("build", build);
let context;
let session;
let moduleReady;

function device() {
    if (!context || context.state === "closed") {
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Context) throw new Error("This browser has no Web Audio output.");
        context = new Context({ latencyHint: "interactive" });
        moduleReady = undefined;
    }
    return context;
}

// egui resolves a canvas click at repaint. Safari needs resume() during the
// originating DOM event. Unlock an empty context; only Audio connects sound.
function activate(event) {
    if (!event.isTrusted || (!session && event.target?.tagName !== "CANVAS")) return;
    try {
        const output = device();
        if (output.state !== "running") output.resume().catch(() => {});
    } catch {
        // The Audio control reports creation and permission errors on request.
    }
}
for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) {
    document.addEventListener(type, activate, { capture: true, passive: true });
}

function fail(s, reason) {
    if (session !== s || s.error) return;
    s.error = reason?.message || String(reason);
    s.node?.disconnect();
}

function attach(s, output) {
    moduleReady ??= output.audioWorklet.addModule(processor).catch(error => {
        moduleReady = undefined;
        throw error;
    });
    moduleReady.then(() => {
        if (session !== s || s.error) return;
        const node = new AudioWorkletNode(output, "analog-sim-output", {
            numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2]
        });
        s.node = node;
        node.onprocessorerror = () => fail(s, "The audio processor stopped. Click Audio to reconnect.");
        node.port.onmessageerror = () => fail(s, "Could not read the audio processor response.");
        node.port.onmessage = ({ data }) => {
            if (session !== s || data.epoch !== s.epoch) return;
            if (data.error) {
                fail(s, data.error);
                return;
            }
            // A foreground renderer can occasionally take longer than the
            // ordinary 50 ms reserve. Add a little headroom per distinct gap.
            if (data.gaps > s.gaps && !s.muted && !document.hidden &&
                output.currentTime - s.lastGrowth >= 0.6) {
                s.lookaheadMs = Math.min(130, s.lookaheadMs + 25);
                s.lastGrowth = output.currentTime;
            }
            s.read = data.read;
            s.quantum = data.quantum;
            s.missing = data.missing;
            s.gaps = data.gaps;
            s.peak = data.peak;
        };
        node.port.postMessage({ type: "reset", epoch: s.epoch });
        node.port.postMessage({ type: "mute", value: s.muted });
        node.connect(output.destination);
    }).catch(error => fail(s, error));
}

function open() {
    try {
        const output = device();
        if (!output.audioWorklet) throw new Error("Audio needs an HTTPS page or localhost with AudioWorklet support.");
        if (session) close();
        const s = {
            epoch: 0, sent: 0, read: 0, quantum: 128, missing: 0, gaps: 0, peak: 0,
            lookaheadMs: 50, lastGrowth: -Infinity,
            muted: false, error: "", node: null
        };
        session = s;
        if (output.state !== "running") output.resume().catch(error => fail(s, error));
        attach(s, output);
        return output.sampleRate;
    } catch (error) {
        close();
        throw String(error?.message || error);
    }
}

function framesNeeded() {
    const s = session;
    if (!s?.node || s.error || context.state !== "running" || document.hidden) return 0;
    const target = Math.ceil(context.sampleRate * s.lookaheadMs / 1000) + s.quantum;
    return Math.max(0, target - (s.sent - s.read));
}

function submit(samples) {
    const s = session;
    if (!s?.node || s.error || !samples.length) return;
    // The input view borrows the Wasm heap; transfer a separate buffer.
    const chunk = samples.slice();
    s.node.port.postMessage({ type: "samples", epoch: s.epoch, chunk }, [chunk.buffer]);
    s.sent += samples.length;
}

function reset() {
    const s = session;
    if (!s) return;
    s.epoch++;
    s.sent = s.read = s.missing = s.gaps = s.peak = 0;
    s.node?.port.postMessage({ type: "reset", epoch: s.epoch });
}

function mute(value) {
    if (!session) return;
    session.muted = value;
    session.node?.port.postMessage({ type: "mute", value });
}

function close() {
    const s = session;
    session = undefined;
    if (s?.node) {
        s.node.onprocessorerror = null;
        s.node.port.onmessage = null;
        s.node.port.onmessageerror = null;
        s.node.port.postMessage({ type: "close" });
        s.node.port.close();
        s.node.disconnect();
    }
}

function error() {
    if (!session) return "";
    if (context.state === "closed") return "The browser audio device closed.";
    return session.error;
}

// A hidden page may stop repainting, so discard its backlog. On return the
// next audible frame will come from the instrument currently on the canvas.
document.addEventListener("visibilitychange", () => {
    if (document.hidden) reset();
});

// This read-only observation reports worklet output after conditioning.
function status() {
    const s = session;
    return {
        state: context?.state ?? "idle", rate: context?.sampleRate ?? 0,
        connected: Boolean(s?.node), muted: s?.muted ?? true, error: error(),
        epoch: s?.epoch ?? 0, submitted: s?.sent ?? 0, consumed: s?.read ?? 0,
        missing: s?.missing ?? 0, gaps: s?.gaps ?? 0, peak: s?.peak ?? 0,
        lookaheadMs: s?.lookaheadMs ?? 50
    };
}

globalThis.analogSimAudio = { open, framesNeeded, submit, reset, mute, close, error, status };

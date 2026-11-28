// A mono speaker monitor. Raw circuit voltages remain available to the scopes.
class SimOutput extends AudioWorkletProcessor {
    constructor() {
        super();
        this.ring = new Float32Array(Math.ceil(sampleRate));
        this.head = this.tail = this.available = 0;
        this.epoch = 0;
        this.read = this.missing = this.gaps = this.sinceReport = this.peak = 0;
        this.starved = false;
        this.running = true;
        this.muted = this.live = this.started = false;
        this.dcPole = Math.exp(-2 * Math.PI * 8 / sampleRate);
        this.previousInput = this.previousFiltered = this.lastOutput = 0;
        this.fadeLength = Math.max(1, Math.floor(sampleRate / 200));
        this.fadeFrom = this.fadeLeft = 0;
        this.port.onmessage = ({ data }) => this.receive(data);
    }

    fade() {
        this.fadeFrom = this.lastOutput;
        this.fadeLeft = this.fadeLength;
    }

    receive(data) {
        if (data.type === "close") {
            this.running = false;
        } else if (data.type === "mute") {
            this.muted = data.value;
        } else if (data.type === "reset") {
            this.epoch = data.epoch;
            this.head = this.tail = this.available = this.read = this.missing = 0;
            this.gaps = this.sinceReport = this.peak = 0;
            this.starved = false;
            this.started = false;
            this.previousInput = this.previousFiltered = 0;
            this.fade();
        } else if (data.type === "samples" && data.epoch === this.epoch) {
            const chunk = data.chunk;
            if (chunk.length > this.ring.length - this.available) {
                this.port.postMessage({ epoch: this.epoch, error: "The audio queue overflowed." });
                this.running = false;
                return;
            }
            const first = Math.min(chunk.length, this.ring.length - this.tail);
            this.ring.set(chunk.subarray(0, first), this.tail);
            if (first < chunk.length) this.ring.set(chunk.subarray(first), 0);
            this.tail = (this.tail + chunk.length) % this.ring.length;
            this.available += chunk.length;
            this.started = true;
        }
    }

    process(_inputs, outputs) {
        if (!this.running) return false;
        const channels = outputs[0];
        if (!channels.length) return true;
        const left = channels[0];
        for (let i = 0; i < left.length; i++) {
            const supplied = this.available > 0;
            let input = 0;
            if (supplied) {
                input = this.ring[this.head];
                if (++this.head === this.ring.length) this.head = 0;
                this.available--;
                this.read++;
                this.starved = false;
            } else if (this.started) {
                if (!this.starved) this.gaps++;
                this.starved = true;
                this.missing++;
            }
            const live = supplied && !this.muted;
            if (live !== this.live) {
                this.fade();
                this.live = live;
            }
            input = Number.isFinite(input) ? Math.max(-1, Math.min(1, input)) : 0;
            const filtered = input - this.previousInput + this.dcPole * this.previousFiltered;
            this.previousInput = input;
            this.previousFiltered = filtered;
            const target = live ? 0.5 * Math.max(-1, Math.min(1, filtered)) : 0;
            this.lastOutput = this.fadeLeft ? target + (--this.fadeLeft / this.fadeLength) * (this.fadeFrom - target) : target;
            left[i] = this.lastOutput;
            this.peak = Math.max(this.peak, Math.abs(this.lastOutput));
        }
        if (channels[1]) channels[1].set(left);
        this.sinceReport += left.length;
        if (this.started && this.sinceReport >= sampleRate / 150) {
            this.sinceReport = 0;
            this.port.postMessage({
                epoch: this.epoch, read: this.read, quantum: left.length,
                missing: this.missing, gaps: this.gaps, peak: this.peak
            });
        }
        return true;
    }
}

registerProcessor("analog-sim-output", SimOutput);

/* A meter on your own microphone that keeps reading while this page is
   in the background.

   Everything else here listens once a frame, and a browser stops giving
   frames to a page nobody is looking at. A speaker reading their notes
   in another window is exactly that page, and theirs is the one whose
   word everyone's ring waits on (voiceLevel.ts). So their loudness is
   measured where sound is processed, which never pauses, and handed
   over about fifty times a second as a message, which a hidden page
   still receives.

   The few lines that run there are below as text and loaded from memory:
   no file to fetch, so nothing between the page and the site (the beta
   gate, a cache) can keep it from loading. Where a browser won't have
   it, the caller reads the microphone once a frame instead. */

const NAME = "agora-voice-meter";

const SOURCE = `
class AgoraVoiceMeter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sum = 0;
    this.n = 0;
    this.every = Math.round(sampleRate * 0.02);
    this.done = false;
    this.port.onmessage = () => { this.done = true; };
  }
  process(inputs) {
    if (this.done) return false;
    const ch = inputs[0] && inputs[0][0];
    const len = ch ? ch.length : 128;
    if (ch) for (let i = 0; i < len; i++) this.sum += ch[i] * ch[i];
    this.n += len;
    if (this.n >= this.every) {
      this.port.postMessage([Math.sqrt(this.sum / this.n), (this.n / sampleRate) * 1000]);
      this.sum = 0;
      this.n = 0;
    }
    return true;
  }
}
registerProcessor("${NAME}", AgoraVoiceMeter);
`;

const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>();

/** Make the meter available on this audio context. False where it can't be. */
export function loadVoiceMeter(ctx: AudioContext): Promise<boolean> {
  let ready = loaded.get(ctx);
  if (!ready) {
    ready = (async () => {
      let url: string | null = null;
      try {
        if (!ctx.audioWorklet || typeof AudioWorkletNode === "undefined") return false;
        url = URL.createObjectURL(new Blob([SOURCE], { type: "text/javascript" }));
        await ctx.audioWorklet.addModule(url);
        return true;
      } catch {
        return false;
      } finally {
        if (url) URL.revokeObjectURL(url);
      }
    })();
    loaded.set(ctx, ready);
  }
  return ready;
}

/** A meter fed by `input`. `heard(rms, ms)` is called for every stretch
    of sound, in order: its loudness and how long it was. Call
    loadVoiceMeter first. The meter plays nothing: what it sends on is
    silence, sent only so the browser keeps it running. */
export function meterOn(ctx: AudioContext, input: AudioNode, heard: (rms: number, ms: number) => void): AudioWorkletNode {
  const node = new AudioWorkletNode(ctx, NAME, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  node.port.onmessage = (ev: MessageEvent) => {
    const d = ev.data as [number, number] | undefined;
    if (Array.isArray(d) && typeof d[0] === "number" && typeof d[1] === "number") heard(d[0], d[1]);
  };
  input.connect(node);
  node.connect(ctx.destination);
  return node;
}

/** Take a meter down: it stops measuring and is let go. */
export function meterOff(node: AudioWorkletNode): void {
  node.port.onmessage = null;
  try { node.port.postMessage(0); } catch { /* its context is already closed */ }
  try { node.disconnect(); } catch { /* already gone */ }
}

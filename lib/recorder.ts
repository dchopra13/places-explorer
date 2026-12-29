// Browser only. Records the microphone and returns a small 16 kHz mono WAV, a format every speech model reads.
// Returns null when the recording is silent: a model given silence can invent a sentence.
const RATE = 16_000;
const SILENCE_PEAK = 0.01; // loudest sample, on a scale of 0 to 1

export async function startRecording(maxSeconds: number, onLimit: () => void): Promise<{ stop: () => Promise<Blob | null> }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const ended = new Promise<void>((resolve) => { rec.onstop = () => resolve(); });
  rec.start();
  const timer = setTimeout(onLimit, maxSeconds * 1000);
  return {
    async stop() {
      clearTimeout(timer);
      if (rec.state !== "inactive") rec.stop();
      await ended;
      stream.getTracks().forEach((t) => t.stop());
      return toWav(new Blob(chunks, { type: rec.mimeType }));
    },
  };
}

async function toWav(recording: Blob): Promise<Blob | null> {
  const ctx = new AudioContext();
  const audio = await ctx.decodeAudioData(await recording.arrayBuffer());
  await ctx.close();
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * RATE)), RATE);
  const src = offline.createBufferSource();
  src.buffer = audio;
  src.connect(offline.destination);
  src.start();
  const samples = (await offline.startRendering()).getChannelData(0);
  if (!samples.some((s) => Math.abs(s) > SILENCE_PEAK)) return null;

  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([view], { type: "audio/wav" });
}

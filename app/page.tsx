"use client";

import { useEffect, useRef, useState } from "react";
import { startRecording } from "../lib/recorder";
import { Icon, Pick, PlaceCard, Reply } from "./ui";

type Grounding = { total: number; grounded: number };
type Msg = { role: "user" | "assistant"; content: string; picks?: Pick[]; grounding?: Grounding };
type Prefs = { summary?: string; category?: string; vibes?: string[]; area?: string; budget?: string; maxTravelMin?: number; timeAvailableMin?: number; avoid?: string[] };

const EXAMPLES = [
  { title: "Work from a cafe", q: "Quiet cafe to work from for 2 hours, open now" },
  { title: "Dinner for two", q: "Date-friendly dinner, mid budget, under 25 minutes" },
  { title: "Get out of the area", q: "Give me 5 places for family dinner more than 30 minutes away" },
  { title: "Fresh air", q: "Something outdoors to do this evening" },
];

// Microphone problems, in words the user can act on.
const MIC_ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Click the icon next to the web address, allow the microphone, then reload the page.",
  "NotAllowedError": "Microphone access is blocked. Click the icon next to the web address, allow the microphone, then reload the page.",
  "audio-capture": "No microphone was found. Check that one is connected and chosen in your system settings.",
  "NotFoundError": "No microphone was found. Check that one is connected and chosen in your system settings.",
  "no-speech": "I did not hear anything. Check the right microphone is selected, then try again.",
};
const MAX_RECORDING_S = 60;

export default function Home() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loc, setLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorder = useRef<Awaited<ReturnType<typeof startRecording>> | null>(null);
  const speechBlocked = useRef(false);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [rated, setRated] = useState<Record<string, boolean>>({});
  const [accessCode, setAccessCode] = useState("");
  const [sessionId] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now())));
  const recRef = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const baseInput = useRef("");
  const lastAsk = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    setVoiceOk(Boolean(navigator.mediaDevices && "MediaRecorder" in window));
  }, []);
  // Keep the newest question at the top, so its answer is read from the start.
  useEffect(() => { lastAsk.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [messages]);

  async function api(path: string, body: unknown, code = accessCode): Promise<Response> {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "x-access-code": code }, body: JSON.stringify(body) });
  }

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    setError(""); setPrefs(null);
    const next: Msg[] = [...messages, { role: "user", content: t }];
    setMessages(next); setInput(""); setBusy(true);
    try {
      const payload = { messages: next.map((m) => ({ role: m.role, content: m.content })), sessionId, location: loc ?? undefined };
      let res = await api("/api/chat", payload);
      if (res.status === 401) {
        const code = window.prompt("Access code?") ?? "";
        setAccessCode(code);
        res = await api("/api/chat", payload, code);
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Request failed");
      setMessages([...next, { role: "assistant", content: data.reply, picks: data.picks, grounding: data.grounding }]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function useMyLocation() {
    navigator.geolocation.getCurrentPosition(
      (p) => setLoc({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => setError("Location permission denied. Type an area name instead.")
    );
  }

  // Dictation uses the browser's own speech service when it works. Some browsers do not have one or block it,
  // so then the app records the voice itself and Gemini writes it down (/api/transcribe).
  function toggleMic() {
    if (transcribing) return;
    setError("");
    if (listening) {
      if (recorder.current) finishRecording(); else recRef.current?.stop();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR || speechBlocked.current) { record(); return; }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.continuous = true;      // keeps listening through your thinking pauses
    rec.interimResults = true;
    baseInput.current = input ? input + " " : "";
    let failed = false;
    rec.onresult = (ev: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      let text = "";
      for (let i = 0; i < ev.results.length; i++) text += ev.results[i][0].transcript;
      setInput(baseInput.current + text);
    };
    rec.onend = () => { if (!failed) setListening(false); };
    rec.onerror = (ev: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      failed = true;
      setListening(false);
      if (["network", "service-not-allowed", "language-not-supported"].includes(ev.error)) {
        speechBlocked.current = true;
        record();
      } else if (ev.error !== "aborted") setError(MIC_ERRORS[ev.error] ?? `Dictation stopped (${ev.error}).`);
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      speechBlocked.current = true;
      record();
    }
  }

  async function record() {
    try {
      recorder.current = await startRecording(MAX_RECORDING_S, () => finishRecording());
      setListening(true);
    } catch (e) {
      setError(MIC_ERRORS[(e as Error).name] ?? `Could not start the microphone: ${(e as Error).message}`);
    }
  }

  async function finishRecording() {
    const r = recorder.current;
    if (!r) return;
    recorder.current = null;
    setListening(false); setTranscribing(true);
    try {
      const wav = await r.stop();
      if (!wav) throw new Error(MIC_ERRORS["no-speech"]);
      const res = await fetch("/api/transcribe", { method: "POST", headers: { "Content-Type": "audio/wav", "x-access-code": accessCode }, body: wav });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not turn that into text");
      if (data.text) setInput((v) => (v ? `${v} ${data.text}` : data.text));
      else setError(MIC_ERRORS["no-speech"]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTranscribing(false);
    }
  }

  async function summarise() {
    setError("");
    const res = await api("/api/voice-summary", { transcript: input, sessionId });
    const data = await res.json();
    if (!res.ok) return setError(data.error ?? "Could not summarise");
    setPrefs(data.preferences);
  }

  async function savePrefs() {
    if (!prefs?.summary) return;
    const res = await api("/api/feedback", { name: "My preferences", note: prefs.summary, kind: "preferences", sessionId });
    if (!res.ok) return setError("Could not save your preferences.");
    setPrefs(null);
  }

  async function feedback(p: Pick, liked: boolean) {
    const res = await api("/api/feedback", { placeId: p.id, name: p.name, liked, category: p.type, sessionId });
    if (!res.ok) return setError("Could not save your feedback.");
    setRated((r) => ({ ...r, [p.id]: liked }));
  }

  const composer = (
    <form className={`composer ${listening ? "listening" : ""}`} onSubmit={(e) => { e.preventDefault(); send(input); }}>
      <input
        value={input} onChange={(e) => setInput(e.target.value)} aria-label="What are you looking for?"
        placeholder={transcribing ? "Writing down what you said…" : listening ? "Listening… press stop when done" : messages.length ? "Ask for something else" : "Quiet cafe near Koregaon Park, 2 hours"}
      />
      {voiceOk && (
        <button type="button" className={`round mic ${listening ? "on" : ""}`} onClick={toggleMic} disabled={transcribing} aria-label={listening ? "Stop dictating" : "Dictate"}>
          <Icon name={listening ? "stop" : "mic"} size={20} />
        </button>
      )}
      <button className="round send" type="submit" disabled={busy || transcribing || !input.trim()} aria-label="Send"><Icon name="send" size={20} /></button>
    </form>
  );

  return (
    <div className="app">
      <header className="top">
        <span className="brand"><Icon name="pin" size={22} />Places Explorer</span>
        <button className={`btn ${loc ? "set" : ""}`} onClick={useMyLocation}>{loc ? <><Icon name="check" size={16} />Location on</> : "Use my location"}</button>
        {messages.length > 0 && <button className="btn" onClick={() => { setMessages([]); setPrefs(null); setError(""); }} disabled={busy}><Icon name="plus" size={16} /><span>New search</span></button>}
      </header>

      <main className={messages.length === 0 ? "start" : "chat"}>
        {messages.length === 0 && (
          <>
            <h1>Where do you feel like going?</h1>
            <p className="lead">Say the mood, the area and how far you will travel. Live places and traffic, ranked around what you like.</p>
            <div className="examples">
              {EXAMPLES.map((e) => <button key={e.q} onClick={() => send(e.q)}><b>{e.title}</b>{e.q}</button>)}
            </div>
          </>
        )}
        {messages.map((m, i) => m.role === "user" ? <p key={i} className="ask" ref={i >= messages.length - 2 ? lastAsk : undefined}>{m.content}</p> : (
          <section key={i} className="answer">
            <Reply text={m.content} />
            {m.grounding && m.grounding.total > 0 && (
              <p className={`checked ${m.grounding.grounded < m.grounding.total ? "warn" : ""}`}><Icon name="check" size={15} />{m.grounding.grounded} of {m.grounding.total} facts match the data</p>
            )}
            {m.picks && m.picks.length > 0 && (
              <div className="cards">
                {m.picks.map((p, n) => <PlaceCard key={p.id} pick={p} rank={n + 1} rated={rated[p.id]} onRate={(liked) => feedback(p, liked)} />)}
              </div>
            )}
          </section>
        ))}
        {busy && (
          <div className="working" role="status">
            <p>Searching live places and checking travel times…</p>
            <div className="ghost" /><div className="ghost" />
          </div>
        )}
      </main>

      <div className="dock">
        {error && <p className="err" role="alert">{error}</p>}
        {prefs && (
          <div className="panel">
            <p><b>{prefs.summary}</b></p>
            <p className="meta">
              {[prefs.category, prefs.area, prefs.budget, prefs.maxTravelMin && `up to ${prefs.maxTravelMin} min`, prefs.timeAvailableMin && `${prefs.timeAvailableMin} min free`, prefs.vibes?.join(", "), prefs.avoid?.length && `avoid ${prefs.avoid.join(", ")}`].filter(Boolean).join(" · ")}
            </p>
            <div className="actions">
              <button className="btn primary" onClick={() => { setInput(prefs.summary ?? ""); setPrefs(null); }}>Use as request</button>
              <button className="btn" onClick={savePrefs}>Save to my taste</button>
              <button className="btn" onClick={() => setPrefs(null)}>Dismiss</button>
            </div>
          </div>
        )}
        {input.length > 60 && !prefs && !listening && <button className="btn tidy" onClick={summarise}>Tidy up this long request</button>}
        {composer}
      </div>
    </div>
  );
}

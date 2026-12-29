"use client";

import { useEffect, useRef, useState } from "react";

type Pick = {
  id: string; name: string; address: string; rating?: number; ratingCount?: number; priceLevel?: number;
  openNow?: boolean; weekdayHours?: string[]; mapsUrl: string; type?: string; travelMin: number; travelEstimated: boolean; reasons: string[];
};
type Grounding = { total: number; grounded: number };
type Msg = { role: "user" | "assistant"; content: string; picks?: Pick[]; grounding?: Grounding };
type Prefs = { summary?: string; category?: string; vibes?: string[]; area?: string; budget?: string; maxTravelMin?: number; timeAvailableMin?: number; avoid?: string[] };

const EXAMPLES = [
  "Quiet cafe to work from for 2 hours, open now",
  "Live music tonight, lively but not too loud",
  "Date-friendly dinner, mid budget, under 25 minutes",
  "Something outdoors to do this evening",
];

// The model puts place names in **bold**; everything else is plain text.
function Rich({ text }: { text: string }) {
  return <>{text.replace(/^\s*[*-] /gm, "• ").split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</>;
}

// Why dictation stopped, in words the user can act on.
const MIC_ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Click the icon next to the web address, allow the microphone, then reload the page.",
  "service-not-allowed": "This browser does not allow speech recognition here. Open the site in Chrome or Edge.",
  "audio-capture": "No microphone was found. Check that one is connected and chosen in your system settings.",
  "network": "This browser could not reach its speech service. Open the site in Chrome or Edge and check your connection.",
  "no-speech": "I did not hear anything. Check the right microphone is selected, then try again.",
  "language-not-supported": "This browser does not support English (India) dictation. Try Chrome.",
};

export default function Home() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loc, setLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const [ready, setReady] = useState(false);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [rated, setRated] = useState<Record<string, boolean>>({});
  const [accessCode, setAccessCode] = useState("");
  const [sessionId] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now())));
  const recRef = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const baseInput = useRef("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    setVoiceOk(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    setReady(true);
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, busy]);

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

  function toggleMic() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;
    if (listening) { recRef.current?.stop(); return; }
    setError("");
    const rec = new SR();
    rec.lang = "en-IN";
    rec.continuous = true;      // keeps listening through your thinking pauses
    rec.interimResults = true;
    baseInput.current = input ? input + " " : "";
    rec.onresult = (ev: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      let text = "";
      for (let i = 0; i < ev.results.length; i++) text += ev.results[i][0].transcript;
      setInput(baseInput.current + text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = (ev: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      setListening(false);
      if (ev.error !== "aborted") setError(MIC_ERRORS[ev.error] ?? `Dictation stopped (${ev.error}).`);
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch (e) {
      setError(`Could not start the microphone: ${(e as Error).message}`);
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

  return (
    <main className="wrap">
      <h1>Places Explorer</h1>
      <div className="sub">Tell me the vibe, how far you will go and how long you have. {loc ? "Using your location." : "Name an area, or share your location."}</div>
      <div className="row" style={{ marginTop: 0, marginBottom: 10 }}>
        <button onClick={useMyLocation}>{loc ? "Location set" : "Use my location"}</button>
      </div>
      {messages.length === 0 && (
        <div className="chips">{EXAMPLES.map((e) => <button key={e} className="chip" onClick={() => send(e)}>{e}</button>)}</div>
      )}
      <div className="chat">
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role === "user" ? "user" : "bot"}`}>
            <Rich text={m.content} />
            {m.picks && m.picks.length > 0 && (
              <div className="cards">
                {m.picks.map((p) => (
                  <div className="card" key={p.id}>
                    <h3>{p.name}</h3>
                    <div className="meta">{p.type ?? "Place"} · {p.address}</div>
                    <div className="row">
                      {p.openNow !== undefined && <span className={`badge ${p.openNow ? "ok" : ""}`}>{p.openNow ? "Open now" : "Closed now"}</span>}
                      <span className="badge">{p.travelMin} min{p.travelEstimated ? " (est.)" : ""}</span>
                      {p.rating && <span className="badge">{p.rating.toFixed(1)} ★ ({p.ratingCount ?? 0})</span>}
                      {p.priceLevel !== undefined && <span className="badge">{"₹".repeat(Math.max(1, p.priceLevel))}</span>}
                    </div>
                    <div className="meta" style={{ marginTop: 6 }}>{p.reasons.join(" · ")}</div>
                    <div className="row">
                      <a href={p.mapsUrl} target="_blank" rel="noreferrer">Open in Maps</a>
                      <button onClick={() => feedback(p, true)} aria-label={`Like ${p.name}`} aria-pressed={rated[p.id] === true}>👍</button>
                      <button onClick={() => feedback(p, false)} aria-label={`Dislike ${p.name}`} aria-pressed={rated[p.id] === false}>👎</button>
                      {p.id in rated && <span className="meta">Saved</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {m.grounding && m.grounding.total > 0 && (
              <div className="meta" style={{ marginTop: 6 }}>{m.grounding.grounded} of {m.grounding.total} facts match live data</div>
            )}
          </div>
        ))}
        {busy && <div className="msg bot">Thinking…</div>}
        {error && <div className="err">{error}</div>}
        <div ref={endRef} />
      </div>
      {prefs && (
        <div className="panel">
          <strong>Heard:</strong> {prefs.summary}
          <div className="meta">
            {[prefs.category, prefs.area, prefs.budget, prefs.maxTravelMin && `${prefs.maxTravelMin} min max`, prefs.timeAvailableMin && `${prefs.timeAvailableMin} min available`, prefs.vibes?.length && `vibe: ${prefs.vibes.join(", ")}`, prefs.avoid?.length && `avoid: ${prefs.avoid.join(", ")}`].filter(Boolean).join(" · ")}
          </div>
          <div className="row">
            <button onClick={() => { setInput(prefs.summary ?? ""); setPrefs(null); }}>Use as request</button>
            <button onClick={savePrefs}>Save to my taste profile</button>
            <button onClick={() => setPrefs(null)}>Dismiss</button>
          </div>
        </div>
      )}
      {input.length > 15 && !prefs && <div className="row" style={{ marginTop: 0 }}><button onClick={summarise}>Summarise my voice note</button></div>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        {voiceOk && <button type="button" className={`mic ${listening ? "on" : ""}`} onClick={toggleMic} aria-label="Dictate">{listening ? "■" : "🎤"}</button>}
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={listening ? "Listening… speak now, then press ■ and Send" : "e.g. quiet cafe near Indiranagar, 2 hours"} />
        {!voiceOk && ready && <span className="meta" style={{ alignSelf: "center" }}>Voice needs Chrome or Edge</span>}
        <button className="send" type="submit" disabled={busy}>Send</button>
      </form>
    </main>
  );
}

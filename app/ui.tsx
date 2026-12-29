import type { ReactNode } from "react";

export type Pick = {
  id: string; name: string; address: string; rating?: number; ratingCount?: number; priceLevel?: number;
  openNow?: boolean; mapsUrl: string; summary?: string; type?: string; travelMin: number; travelEstimated: boolean; travelFrom?: string;
  score: number; parts: { vibe: number; rating: number; travel: number; liked: number }; reasons: string[];
};

const PATHS = {
  pin: <><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />,
  send: <path d="M12 19V5M6 11l6-6 6 6" />,
  up: <path d="M7 11v9H4v-9h3Zm0 0 4-8a2.5 2.5 0 0 1 2.5 2.5V9H19a1.8 1.8 0 0 1 1.8 2.1l-1.2 7.2A2 2 0 0 1 17.6 20H7" />,
  down: <path d="M17 13V4h3v9h-3Zm0 0-4 8a2.5 2.5 0 0 1-2.5-2.5V15H5a1.8 1.8 0 0 1-1.8-2.1l1.2-7.2A2 2 0 0 1 6.4 4H17" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  car: <><path d="M4 16v-3.5L6 7.5A2 2 0 0 1 7.9 6h8.2A2 2 0 0 1 18 7.5l2 5V16M4 16h16M4 16v2M20 16v2M4.5 12h15" /></>,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5Z" fill="currentColor" stroke="none" />,
  out: <path d="M8 16 16.5 7.5M9.5 7h7.5v7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
};
export function Icon({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

// Replies are plain text with **bold** place names and "* " bullets.
export function Reply({ text }: { text: string }) {
  const bold = (s: string): ReactNode[] => s.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
  const blocks: ReactNode[] = [];
  let items: ReactNode[] = [];
  const flush = () => { if (items.length) { blocks.push(<ul key={blocks.length}>{items}</ul>); items = []; } };
  for (const line of text.split("\n")) {
    const bullet = line.match(/^\s*(?:[*-]|\d+\.)\s+(.*)$/);
    if (bullet) items.push(<li key={items.length}>{bold(bullet[1])}</li>);
    else if (line.trim()) { flush(); blocks.push(<p key={blocks.length}>{bold(line)}</p>); }
  }
  flush();
  return <div className="reply">{blocks}</div>;
}

const FACTORS = [["vibe", "Vibe"], ["rating", "Rating"], ["travel", "Travel"], ["liked", "Your taste"]] as const;

export function PlaceCard({ pick: p, rank, rated, onRate }: { pick: Pick; rank: number; rated?: boolean; onRate: (liked: boolean) => void }) {
  const taste = p.reasons.find((r) => r.includes("you liked"));
  return (
    <article className="card">
      <span className="rank" aria-label={`Rank ${rank}`}>{rank}</span>
      <div className="card-body">
        <header>
          <h3>{p.name}</h3>
          <span className="score" title="Overall score out of 100">{Math.round(p.score * 100)}</span>
        </header>
        <p className="facts">
          {p.rating && <span className="star"><Icon name="star" size={14} />{p.rating.toFixed(1)}<small>({(p.ratingCount ?? 0).toLocaleString("en-IN")})</small></span>}
          {p.type && <span>{p.type}</span>}
          {p.priceLevel !== undefined && p.priceLevel > 0 && <span aria-label={`Price level ${p.priceLevel} of 4`}>{"₹".repeat(p.priceLevel)}</span>}
          {p.openNow !== undefined && <span className={p.openNow ? "open" : "closed"}>{p.openNow ? "Open now" : "Closed now"}</span>}
        </p>
        <p className="trip"><Icon name="car" size={16} /><b>{p.travelEstimated ? "about " : ""}{p.travelMin} min</b> from {p.travelFrom ?? "the area"}{p.travelEstimated && <small>estimated, no live traffic</small>}</p>
        {p.summary && <p className="summary">{p.summary}</p>}
        {taste && <p className="taste">{taste[0].toUpperCase() + taste.slice(1)}</p>}
        <details>
          <summary>Why it ranked here</summary>
          <dl className="bars">
            {FACTORS.map(([key, label]) => (
              <div key={key}><dt>{label}</dt><dd><i style={{ width: `${Math.round(p.parts[key] * 100)}%` }} /></dd><dd>{Math.round(p.parts[key] * 100)}</dd></div>
            ))}
          </dl>
          <p className="address">{p.address}</p>
        </details>
        <footer>
          <a className="btn primary" href={p.mapsUrl} target="_blank" rel="noreferrer">Open in Maps<Icon name="out" size={15} /></a>
          <button className="btn icon" onClick={() => onRate(true)} aria-label={`Like ${p.name}`} aria-pressed={rated === true}><Icon name="up" /></button>
          <button className="btn icon" onClick={() => onRate(false)} aria-label={`Dislike ${p.name}`} aria-pressed={rated === false}><Icon name="down" /></button>
          {rated !== undefined && <span className="saved" role="status">Saved to your taste</span>}
        </footer>
      </div>
    </article>
  );
}

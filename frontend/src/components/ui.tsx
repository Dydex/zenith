import { useEffect, useState, type ReactNode } from "react";

import { chainClockOffset } from "../data/state";
import { addressUrl } from "../lib/chains";
import { shortAddress } from "../lib/format";

/** The current time in seconds, ticking once a second. */
/** The chain's current time, in seconds, ticking every second. */
export function useNow(): number {
  const chainNow = () => Math.floor(Date.now() / 1000) + chainClockOffset;
  const [now, setNow] = useState(chainNow);
  useEffect(() => {
    const t = setInterval(() => setNow(chainNow()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function Section({
  id,
  num,
  title,
  notes,
  children,
}: {
  id: string;
  num: string;
  title: ReactNode;
  notes?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="section" aria-labelledby={`${id}-title`}>
      <div className="section-margin">
        <div className="section-num">§ {num}</div>
        <h2 id={`${id}-title`} className="section-title">
          {title}
        </h2>
        {notes}
      </div>
      <div className="section-body">{children}</div>
    </section>
  );
}

export function Figure({
  label,
  value,
  sub,
  big,
  tone,
  loading,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  big?: boolean;
  tone?: "good" | "bad";
  loading?: boolean;
}) {
  return (
    <div className="figure">
      <span className="figure-label">{label}</span>
      <span className={`figure-value ${big ? "big" : ""} ${tone ?? ""} ${loading ? "skeleton" : ""}`}>
        {loading ? "000.000" : value}
      </span>
      {sub && <span className="figure-sub">{sub}</span>}
    </div>
  );
}

export function Gauge({ value, color, marker, markerColor = "var(--ink)" }: { value: number; color: string; marker?: number; markerColor?: string }) {
  const w = Math.max(0, Math.min(1, value));
  return (
    <div className="gauge" role="presentation">
      <span style={{ width: `${w * 100}%`, background: color }} />
      {marker !== undefined && (
        <i
          style={{
            position: "absolute",
            left: `${Math.max(0, Math.min(1, marker)) * 100}%`,
            top: -2,
            bottom: -2,
            width: 2,
            background: markerColor,
          }}
        />
      )}
    </div>
  );
}

export function Addr({ address, href, full }: { address: string; href?: string; full?: boolean }) {
  return (
    <a className="mono" href={href ?? addressUrl(address)} target="_blank" rel="noreferrer" title={address}>
      {full ? address : shortAddress(address)}
    </a>
  );
}

export function Swatch({ color }: { color: string }) {
  return <span className="swatch" style={{ background: color }} />;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="section-note">{children}</p>;
}

/** Measures an element's width, for charts that draw in real pixels. */
export function useWidth<T extends HTMLElement>(initial = 800): [(el: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width];
}

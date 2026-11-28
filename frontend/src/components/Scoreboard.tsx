import type { ZenithState } from "../data/state";
import type { ChainEvent } from "../lib/events";
import { STATUS_LABEL, bondCover, headroom, pct, sleeveColor, sleeveName, statusOf, vsTwin } from "../lib/derive";
import { fmtSigned, fmtToken } from "../lib/format";
import { Addr, Gauge, Swatch } from "./ui";

export function Scoreboard({
  state,
  events,
  selected,
  onSelect,
}: {
  state: ZenithState;
  events?: ChainEvent[];
  selected: number;
  onSelect: (id: number) => void;
}) {
  const free = 3 - (state.sleeves.length - 1);
  return (
    <div>
      <div className="scroll-x">
        <table className="table scoreboard">
          <thead>
            <tr>
              <th>Sleeve · curator</th>
              <th className="r">Value, zETH</th>
              <th className="r">Against the twin</th>
              <th>Breaker</th>
              <th>Bond</th>
              <th className="r">Excess this period</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {state.sleeves.map((s) => {
              const status = statusOf(s, events);
              const twin = vsTwin(s);
              const room = headroom(s, state.breakerBps);
              const { bond, cover } = bondCover(s, state.bondBps);
              const isTwin = s.id === 0;
              return (
                <tr
                  key={s.id}
                  className={isTwin ? "" : "selectable"}
                  aria-selected={selected === s.id}
                  onClick={() => !isTwin && onSelect(s.id)}
                  tabIndex={isTwin ? undefined : 0}
                  onKeyDown={(e) => !isTwin && (e.key === "Enter" || e.key === " ") && onSelect(s.id)}
                >
                  <td className="nowrap">
                    <span className="row">
                      <Swatch color={sleeveColor(s.id)} />
                      <span className="stack-tight" style={{ gap: 0 }}>
                        <span className="serif" style={{ fontSize: 16 }}>
                          {sleeveName(s.id)}
                        </span>
                        <span className="tiny muted">{isTwin ? "nobody: full range" : <Addr address={s.curator} />}</span>
                      </span>
                    </span>
                  </td>
                  <td className="r num">{s.value === undefined ? "—" : fmtToken(s.value, 3)}</td>
                  <td className={`r num ${twin === undefined ? "" : twin >= 0 ? "good" : "bad"}`}>
                    {isTwin ? <span className="muted">level</span> : twin === undefined ? "—" : pct(twin, 3)}
                  </td>
                  <td style={{ minWidth: 120 }}>
                    {isTwin ? (
                      <span className="muted small">sets the line</span>
                    ) : s.breaker?.passive ? (
                      <span className="small bad">passive</span>
                    ) : room === undefined ? (
                      <span className="muted small">arms at first tick</span>
                    ) : (
                      <div className="stack-tight">
                        <Gauge value={room / 0.05} color={room < 0.015 ? "var(--trip)" : "var(--ink)"} />
                        <span className="tiny mono muted">{(room * 100).toFixed(2)} pts to trip</span>
                      </div>
                    )}
                  </td>
                  <td style={{ minWidth: 110 }}>
                    {isTwin ? (
                      <span className="muted small">none needed</span>
                    ) : (
                      <div className="stack-tight">
                        <Gauge value={cover === undefined ? 0 : Math.min(1, cover / 3)} color={cover !== undefined && cover < 1 ? "var(--trip)" : "var(--ink)"} marker={1 / 3} markerColor="var(--trip)" />
                        <span className="tiny mono muted">
                          {fmtToken(bond, 2)} · {cover === undefined ? "—" : `${cover.toFixed(2)}×`}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="r num">{isTwin ? <span className="muted">—</span> : fmtSigned(s.score.excess, 6)}</td>
                  <td>
                    <span className={`chip ${status === "tripped" || status === "closed" ? "warn" : status === "twin" ? "solid" : ""}`}>
                      {STATUS_LABEL[status]}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="spread tiny muted table-foot">
        <span>
          Bond gauges mark the 5% minimum at the tick; a sleeve below it can be closed by anyone. {free > 0 ? `${free} of 3 curator slots free.` : "Every curator slot is taken."}
        </span>
        <span>Select a sleeve to see its race against the twin.</span>
      </div>
    </div>
  );
}

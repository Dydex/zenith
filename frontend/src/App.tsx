import { useEffect, useState } from "react";

import { Act } from "./components/act/Act";
import { LiquidityMap } from "./components/charts/LiquidityMap";
import { Footer } from "./components/Footer";
import { Evidence, Hero } from "./components/Hero";
import { Ledger } from "./components/Ledger";
import { Loop } from "./components/Loop";
import { Scoreboard } from "./components/Scoreboard";
import { SleeveDetail } from "./components/SleeveDetail";
import { TopBar } from "./components/TopBar";
import { Note, Section } from "./components/ui";
import { useEvents, useZenith } from "./data/hooks";
import { useSeries } from "./data/series";

export function App() {
  const zenith = useZenith();
  const state = zenith.data;
  const events = useEvents(state ? { number: state.block, timestamp: state.timestamp } : undefined).data;
  const series = useSeries(state);
  const [selected, setSelected] = useState(1);

  // Keep the selection on a sleeve that exists.
  useEffect(() => {
    if (state && !state.sleeves.some((s) => s.id === selected) && state.sleeves.length > 1) setSelected(1);
  }, [state, selected]);

  return (
    <>
      <TopBar />
      <main className="wrap">
        <Hero state={state} sleeveId={selected} series={series} />
        <Evidence />
        {zenith.isError && !state && (
          <div className="panel panel-pad small bad">Could not reach Unichain Sepolia. Retrying…</div>
        )}

        <Section
          id="pool"
          num="01"
          title="One pool, every sleeve"
          notes={
            <>
              <Note>
                Every sleeve's positions sit in the same Uniswap v4 pool and face the same swaps at the same moments.
              </Note>
              <Note>
                The <em>twin</em> is full range and nobody manages it. It is the benchmark every curator is measured
                against.
              </Note>
            </>
          }
        >
          {state ? <LiquidityMap state={state} /> : <div className="skeleton" style={{ height: 340 }} />}
        </Section>

        <Section
          id="scoreboard"
          num="02"
          title="The scoreboard"
          notes={
            <>
              <Note>
                A curator is scored on <em>how it times liquidity</em>, per unit of liquidity, against the twin. Holding
                one narrow range still scores zero.
              </Note>
              <Note>Each week: 20% of a new high to the curator, 20% of a new low from its bond to its depositors.</Note>
            </>
          }
        >
          {state ? (
            <Scoreboard state={state} events={events} selected={selected} onSelect={setSelected} />
          ) : (
            <div className="skeleton" style={{ height: 180 }} />
          )}
        </Section>

        <Section
          id="breaker"
          num="03"
          title="The circuit breaker"
          notes={
            <>
              <Note>
                The score ignores price exposure, so a curator could still lose depositors money. The breaker watches
                <em> value</em>: the sleeve's value per share over the twin's.
              </Note>
              <Note>
                Five percent below its best, anyone can trip it. The sleeve goes to full range and the curator is locked
                out. Pay is unchanged.
              </Note>
            </>
          }
        >
          {state ? <SleeveDetail state={state} sleeveId={selected} series={series} events={events} /> : <div className="skeleton" style={{ height: 420 }} />}
        </Section>

        <Section
          id="loop"
          num="04"
          title="Run by Reactive Network"
          notes={
            <>
              <Note>
                No keeper bot. Reactive's Cron wakes our contract on Lasna every 1,000 blocks, and it asks for a callback
                to the keeper on Unichain.
              </Note>
              <Note>The keeper only accepts calls the callback proxy vouches our contract asked for.</Note>
            </>
          }
        >
          {state ? <Loop state={state} events={events} /> : <div className="skeleton" style={{ height: 300 }} />}
        </Section>

        <Section
          id="act"
          num="05"
          title="Take part"
          notes={
            <>
              <Note>Everything here is a real transaction on Unichain Sepolia with worthless demo tokens.</Note>
              <Note>Each one is simulated first, so a call the hook would refuse says why before you sign.</Note>
            </>
          }
        >
          {state ? <Act state={state} events={events} /> : <div className="skeleton" style={{ height: 300 }} />}
        </Section>

        <Section id="ledger" num="06" title="The ledger" notes={<Note>Every Zenith event since the deployment, newest first.</Note>}>
          <Ledger events={events} />
        </Section>
      </main>
      <Footer />
    </>
  );
}

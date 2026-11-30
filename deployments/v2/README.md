# Zenith v2 (Nov 28–30, 2026)

The second live deployment, the first with the circuit breaker. It was replaced on Nov 30 after an external audit found
these problems in it:

- the hook's own rebalancing swap did not record the block's opening price, so inside one block a chain of rebalances
  could walk the "open" price far from the real one: enough to reshape at a pushed price, force-close a bonded sleeve
  or trip an honest one (fixed by recording the open at every checkpoint);
- a curator could top up its bond once a period's result was known, raising the cap on its fee (the cap is now the bond
  held through the period);
- with the control withdrawn, curators could still shape and were paid on their raw result, and the breaker was off
  (now a sleeve without a live control cannot shape or take deposits, can be closed, and is not scored);
- a tripped curator could resume while depositors remained once the price recovered (now only once they have all left);
- anyone could force-close a funded sleeve that had no shape yet, and a deposit into an unshaped sleeve skipped the bond
  check (forced closes now need liquidity placed, and every deposit needs a bond that covers it);
- the control refused deposits once deployed (it is now always open).

The audit also showed that a static range is not scored at zero once the price leaves it. That is a limit of the
scoring rule, not of this deployment; it is documented in the README.

These contracts are still on chain. Their reactive contract was retired on Nov 30, so nothing sweeps this keeper any
more; every keeper action is still a public function.

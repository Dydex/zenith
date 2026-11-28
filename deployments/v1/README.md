# Zenith v1 (Nov 27–28, 2026)

The first live deployment, replaced on Nov 28 after our own attack tests found four problems in it and a review found
a fifth:

- a curator could reshape its sleeve at a price it had just pushed and trade back through it (fixed by only adding
  liquidity while the price is within 30 ticks of the block's opening price);
- poking the control in the middle of a price excursion inflated every other curator's score (fixed by valuing every
  sleeve at every checkpoint);
- a curator's fee was uncapped while its slash stopped at the bond (both now capped at the bond);
- a slash kept releasing into a sleeve nobody held (the release now pauses);
- a deposit could push a sleeve under its bond and force its curator out (such deposits now revert).

The replacement also added the circuit breaker, which v1 does not have.

These contracts are still on chain and still work as they were written. The reactive contract here cannot be retired,
so it keeps sweeping this deployment's keeper until its balance runs out; the current one can.

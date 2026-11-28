import { deployment } from "../generated/deployment";
import { addressUrl, lasnaAddressUrl } from "../lib/chains";

const REPO = "https://github.com/Dydex/zenith";

export function Footer() {
  const u = deployment.unichain;
  const contracts: [string, string, string][] = [
    ["ZenithHook", u.hook, addressUrl(u.hook)],
    ["ZenithSettler", u.settler, addressUrl(u.settler)],
    ["ZenithKeeper", u.keeper, addressUrl(u.keeper)],
    ["ZenithReactive (Lasna)", deployment.lasna.reactive, lasnaAddressUrl(deployment.lasna.reactive)],
    ["zUSD", u.token0, addressUrl(u.token0)],
    ["zETH", u.token1, addressUrl(u.token1)],
    ["PoolManager", u.poolManager, addressUrl(u.poolManager)],
  ];
  return (
    <footer className="footer">
      <div className="wrap footer-inner">
        <div className="footer-brand">
          <div className="serif" style={{ fontSize: 28 }}>
            Zenith
          </div>
          <p className="small ink2">
            Every figure on this page is read from Unichain Sepolia and Reactive Lasna, or computed exactly as the
            contracts compute it. Quotes are simulations of the real call.
          </p>
          <div className="row-wrap small">
            <a href={REPO} target="_blank" rel="noreferrer">Source</a>
            <a href={`${REPO}/tree/main/evidence`} target="_blank" rel="noreferrer">Evidence</a>
            <a href={`${REPO}/blob/main/docs/threat-model.md`} target="_blank" rel="noreferrer">Threat model</a>
            <a href="https://reactive.network" target="_blank" rel="noreferrer">Reactive Network</a>
          </div>
        </div>
        <dl className="footer-contracts">
          {contracts.map(([name, address, href]) => (
            <div key={name}>
              <dt className="tiny muted">{name}</dt>
              <dd>
                <a className="mono tiny" href={href} target="_blank" rel="noreferrer">{address}</a>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="wrap tiny muted footer-base">
        Uniswap v4 hook for UHI-11. Testnet only: the tokens are worthless demo tokens. Verified on Sourcify.
      </div>
    </footer>
  );
}

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { ForkPanel } from "./components/ForkPanel";
import { announceForkWallet } from "./lib/fork";
import "./styles/global.css";
import "./styles/app.css";
import { TxProvider } from "./wallet/tx";
import { WalletProvider } from "./wallet/wallet";

announceForkWallet();

const queries = new QueryClient({
  defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <WalletProvider>
        <TxProvider>
          <App />
          <ForkPanel />
        </TxProvider>
      </WalletProvider>
    </QueryClientProvider>
  </StrictMode>,
);

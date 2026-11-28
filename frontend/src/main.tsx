import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles/global.css";
import "./styles/app.css";
import { TxProvider } from "./wallet/tx";
import { WalletProvider } from "./wallet/wallet";

const queries = new QueryClient({
  defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <WalletProvider>
        <TxProvider>
          <App />
        </TxProvider>
      </WalletProvider>
    </QueryClientProvider>
  </StrictMode>,
);

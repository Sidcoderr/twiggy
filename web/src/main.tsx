import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource/anek-latin/400.css";
import "@fontsource/anek-latin/600.css";
import "@fontsource/baloo-2/600.css";
import "@fontsource/mukta/400.css";
import "@fontsource/mukta/600.css";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { PlayerRunner } from "./PlayerRunner";
import "./styles.css";
import "./impact-map.css";
import "./systems-studio.css";

const playerMode = new URLSearchParams(window.location.search).get("player") === "1";
const playerTicket = playerMode
  ? new URLSearchParams(window.location.hash.slice(1)).get("ticket") ?? ""
  : "";
if (playerMode && window.location.hash) {
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {playerMode ? <PlayerRunner initialTicket={playerTicket} /> : <App />}
  </React.StrictMode>
);

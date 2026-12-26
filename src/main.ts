import "./style.css";
import { App } from "./App";

try {
  const app = new App(document.getElementById("game") as HTMLCanvasElement);
  // Opening the page with ?debug exposes the app to browser tests.
  if (new URLSearchParams(window.location.search).has("debug")) {
    Object.assign(window, { __app: app });
  }
} catch (error) {
  console.error(error);
  const message = document.getElementById("failed");
  if (message) message.hidden = false;
}

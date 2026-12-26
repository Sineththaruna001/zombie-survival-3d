import "./style.css";
import { App } from "./App";
import { loadModels } from "./view/models";

const find = (id: string) => document.getElementById(id);

try {
  const models = await loadModels();
  const app = new App(find("game") as HTMLCanvasElement, find("numbers") as HTMLCanvasElement, models);
  // Opening the page with ?debug exposes the app to browser tests.
  if (new URLSearchParams(window.location.search).has("debug")) {
    Object.assign(window, { __app: app });
  }
} catch (error) {
  console.error(error);
  const message = find("failed");
  if (message) message.hidden = false;
} finally {
  find("loading")?.remove();
}

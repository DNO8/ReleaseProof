import React from "react";
import { createRoot } from "react-dom/client";
import Heatwave from "./vendor/heatwave/Heatwave.jsx";

const host = document.getElementById("hero-heatwave");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const narrow = matchMedia("(max-width: 700px)");
const colors = ["#4a3a9c", "#8eb2ea", "#6e8c3c", "#d6f2ef", "#f2d48c"];
let root;

function reconcile() {
  if (reducedMotion.matches) {
    root?.unmount();
    root = undefined;
    return;
  }
  root ??= createRoot(host);
  root.render(
    <Heatwave colors={colors} source="bottom" spacing={1} spread={1}
      heat={1} speed={1} intro={false} mouseInteraction={true} clickWave={true}
      dpr={narrow.matches ? 0.9 : 1} />
  );
}

reducedMotion.addEventListener("change", reconcile);
narrow.addEventListener("change", reconcile);
reconcile();

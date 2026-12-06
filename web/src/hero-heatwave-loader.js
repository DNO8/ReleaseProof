const motion = matchMedia("(prefers-reduced-motion: reduce)");
function loadHeatwave() {
  if (motion.matches) return;
  motion.removeEventListener("change", loadHeatwave);
  // A failed decorative chunk must not prevent the signing demo from running.
  void import("./hero-heatwave.jsx").catch(() => {});
}
motion.addEventListener("change", loadHeatwave);
loadHeatwave();

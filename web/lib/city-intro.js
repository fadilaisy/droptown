const BUILDINGS = 'g[id^="tower-"], #industrial-energy-plant, #foreground-parcel-terminal';
let pendingArt;

export function loadCityArt() {
  if (!pendingArt) {
    pendingArt = fetch("/city-art.svg").then((response) => {
      if (!response.ok) throw new Error("City artwork unavailable");
      return response.text();
    }).catch((error) => {
      pendingArt = undefined;
      throw error;
    });
  }
  return pendingArt;
}

export function revealCity(svg, introDone, onReady) {
  const buildings = [...svg.querySelectorAll(BUILDINGS)];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const complete = () => {
    svg.dataset.intro = "ready";
    onReady?.();
  };
  if (introDone || reduced || !buildings[0]?.animate) {
    complete();
    return () => {};
  }
  svg.dataset.intro = "playing";
  const animations = buildings.map((building, index) => building.animate([
    { opacity: 0, transform: "translateY(20px) scale(.92)", offset: 0 },
    { opacity: 1, transform: "translateY(-7px) scale(1.025)", offset: .68 },
    { opacity: 1, transform: "none", offset: 1 },
  ], { duration: 300, delay: index * 33, fill: "both", easing: "cubic-bezier(.2,.7,.3,1)" }));
  let cancelled = false;
  Promise.all(animations.map((animation) => animation.finished)).then(() => {
    if (!cancelled) complete();
    animations.forEach((animation) => animation.cancel());
  }).catch(() => {});
  return () => {
    cancelled = true;
    animations.forEach((animation) => animation.cancel());
  };
}

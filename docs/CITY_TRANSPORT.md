# Drop City — Two-layer transportation

## Intent
Ground roads explain the physical city; elevated routes explain gasless token delivery. Mayor approval is a prerequisite, not a physical delivery waypoint.

## Map geometry and semantics
- Preserve the existing 976 × 560 SVG street network beneath buildings; add muted access spurs to the Factory, Central Civic (Mayor Hall), and East Observatory (Scout HQ). Residential plots retain their streets.
- Assign the Factory/vault launch pad at (190, 284), visually marked on the roof. Central Civic and East Observatory are designated landmarks; do not reassign their wallet windows or alter property indices.
- Use the existing recipient window path midpoint as the exact arrival coordinate.
- Draw one cubic Bézier from the launch pad to that window. Horizontal control points at 28% and 72% of the displacement; both control heights lifted 38–110 SVG units above the higher endpoint, clamped to y ≥ 12. No street or Mayor waypoints.

## Rendering and behavior
- Static SVG group `#roads[data-layer=ground-roads]` below buildings. No delivery animation changes its color.
- Dynamic SVG group `#air-routes[data-layer=elevated-flight]` above the art. Each new confirmed Courier delivery creates one dashed cyan arc with halo, directional pod, and arrival ring. Animate using SVG path length, 1.4–3.2 seconds, then remove the entire flight group.
- Seed seen transaction IDs on first load, retain seen IDs for the mounted city, and animate only newly observed confirmed events. No flights on failed or pending transactions. No simulated live payment.
- Confirmed gasless delivery cards with a mapped wallet offer Replay flight, a presentation-only action that focuses the map and does not submit a new transaction or request a signature. Replay is hidden under reduced motion and cannot duplicate an active flight.
- Window lighting remains derived from authoritative chain-backed city state, never from animation completion. Thus the visual replay can overlap an already confirmed window.
- Reduced-motion users see the confirmed window and feed without moving live pods. Sample mode uses identical geometry, with explicit simulation wording and no live relay.
- Permanent map labels name Factory / Vault, Mayor Hall, and Scout HQ; they are drawn outside the tower groups to preserve all parsed wallet slots. Map legend explains ground roads and gasless air routes. Existing wallet selection and claim drawer remain unchanged.

## Acceptance
1. Ground roads visible before, during, and after payment.
2. No historical flights on initial load; no duplicate transaction animation on polling.
3. Confirmed live delivery travels from (190,284) directly to recipient window above the street layer, then cleans up.
4. Sample uses the same geometry and cannot create live transactions.
5. Stable window allocation, private case visibility and gasless claim retry remain intact.
6. Browser CI checks live local-chain delivery, sample geometry, explicit replay, static landmark labels and route cleanup; pure geometry tests check direct route endpoints.

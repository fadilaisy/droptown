// Your house in the city: one isometric house (Neon Metropolis colours) whose window lights up when the claim confirms.
export default function MiniHouse({ lit }) {
  return (
    <svg width="90" height="80" viewBox="0 0 90 80" role="img" aria-label={lit ? "Your house: window lit (claimed)" : "Your house: window dark"}>
      <polygon points="45,4 86,26 45,48 4,26" fill="#3a4660" stroke="#82e1e5" />
      <polygon points="4,26 45,48 45,78 4,56" fill="#26324a" stroke="#43516a" />
      <polygon points="45,48 86,26 86,56 45,78" fill="#1c263c" stroke="#43516a" />
      <polygon data-testid="window" points="58,48 72,40 72,52 58,60" fill={lit ? "var(--lit)" : "#102333"} stroke={lit ? "var(--lit)" : "#3d4961"} />
    </svg>
  );
}

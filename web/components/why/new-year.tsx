// Stable positions for server rendering, first paint and the still scene.
const flakes = Array.from({ length: 112 }, (_, i) => {
  const phase = (i * 37 + i * i * 11 + 19) % 113 / 113;
  const seconds = 17 + (i * 7) % 13;
  return <i key={i} style={{
    left: `${(i * 67 + 4) % 113 / 1.13}%`, top: `var(--ny-start,${phase * 100}%)`,
    animationDuration: `${seconds}s`, animationDelay: `-${seconds * phase}s`,
  }}/>;
});

export function NewYear() {
  return <div className="wb-newyear" aria-hidden="true">
    <div className="ny-dragon"/>
    <div className="ny-hills"/>
    <div className="ny-snow">{flakes}</div>
  </div>;
}

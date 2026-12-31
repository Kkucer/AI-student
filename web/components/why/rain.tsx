// Scatter impacts over the water, keeping the boat clear in both compositions.
const rings = Array.from({ length: 36 }, (_, i) => {
  const x = (i * 37 + 3) % 101;
  const depth = (i * 17 + i * i * 3) % 41;
  const top = x > 50 && x < 96 ? 65 + depth * .8 : 6 + depth * 2.2;
  return <i key={i} style={{
    left: `${x}%`, top: `${top}%`, width: `${20 + top * .56}px`,
    animationDelay: `-${(i * 1.73) % 5}s`, animationDuration: `${2.6 + (i * 7 % 13) * .16}s`,
  }}/>;
});

export function Rain() {
  return <div className="wb-rain">
    <div className="rain-curtain"><div className="rain-far"/><div className="rain-near"/></div>
    <div className="rain-lake">{rings}</div>
  </div>;
}

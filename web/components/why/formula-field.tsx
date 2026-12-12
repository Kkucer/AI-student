import type { CSSProperties } from "react";
import katex from "katex";

// Keep the same-sized slots while rotating through related math and physics formulas.
const formulas = {
  wide: [
    String.raw`\widehat f(\xi)=\int_{-\infty}^{\infty} f(x)e^{-2\pi i x\xi}\,dx`,
    String.raw`\int_a^b f(x)\,dx=\lim_{\|P\|\to0}\sum_i f(\xi_i)\Delta x_i`,
    String.raw`s=\int_a^b\sqrt{1+(y')^2}\,dx`,
    String.raw`R_\theta=\begin{pmatrix}\cos\theta&-\sin\theta\\\sin\theta&\cos\theta\end{pmatrix}`,
  ],
  medium: [
    String.raw`e^{i\theta}=\cos\theta+i\sin\theta`,
    String.raw`\frac{\partial^2 u}{\partial t^2}=c^2\nabla^2 u`,
    String.raw`\int_a^b f'(x)\,dx=f(b)-f(a)`,
    String.raw`\lim_{h\to0}\frac{f(x+h)-f(x)}{h}`,
    String.raw`\oint_C\mathbf F\cdot d\mathbf r`,
    String.raw`x(t)=A\cos(\omega t+\varphi)`,
    String.raw`E=\tfrac12mv^2-\frac{GMm}{r}`,
    String.raw`\mathbf F=-\frac{GMm}{r^3}\mathbf r`,
    String.raw`R^{\mathsf T}R=I,\quad\det R=1`,
    String.raw`(f\circ g)'=(f'\circ g)g'`,
    String.raw`\int u\,dv=uv-\int v\,du`,
  ],
  compact: [
    String.raw`\nabla\cdot\mathbf B=0`,
    String.raw`\sum_{k=0}^{n-1}ar^k`,
    String.raw`\psi(x,t)`,
    String.raw`\lambda\nu=c`,
    String.raw`\omega=\sqrt{k/m}`,
    String.raw`\mathbf L=\mathbf r\times\mathbf p`,
    String.raw`\det A=ad-bc`,
    String.raw`\frac{d\mathbf L}{dt}=\boldsymbol\tau`,
    String.raw`\frac{T^2}{a^3}\simeq\frac{4\pi^2}{GM}`,
    String.raw`\mathbf L=\mathsf I\boldsymbol\omega`,
    String.raw`(e^x)'=e^x`,
  ],
};

const slots = [
  { pool: "wide", initial: 0, x: 61, y: 37, size: 3.45, depth: .72, dx: 28, dy: -13 },
  { pool: "medium", initial: 0, x: 28, y: 20, size: 2.1, depth: .48, dx: -37, dy: -23 },
  { pool: "compact", initial: 0, x: 89, y: 17, size: 2.3, depth: .36, dx: 36, dy: -31 },
  { pool: "medium", initial: 5, x: 79, y: 69, size: 2.72, depth: .66, dx: 41, dy: 22 },
  { pool: "medium", initial: 2, x: 11, y: 42, size: 2.38, depth: .36, dx: -62, dy: -3 },
  { pool: "medium", initial: 3, x: 52, y: 77, size: 1.52, depth: .29, dx: 8, dy: 35 },
  { pool: "compact", initial: 4, x: 52, y: 13, size: 1.36, depth: .32, dx: 3, dy: -27 },
  { pool: "compact", initial: 5, x: 31, y: 51, size: 1.28, depth: .30, dx: -14, dy: 6 },
  { pool: "medium", initial: 4, x: 97, y: 48, size: 1.8, depth: .38, dx: 38, dy: 0 },
  { pool: "compact", initial: 6, x: 67, y: 91, size: 1.55, depth: .30, dx: 18, dy: 31 },
] as const;

// KaTeX stays on the server. The browser draws from the typeset markup in the templates.
const typeset = Object.fromEntries(Object.entries(formulas).map(([pool, entries]) => [
  pool,
  entries.map(tex => katex.renderToString(tex, { output: "html", throwOnError: true, trust: false })),
]));

function strand(index: number) {
  // Smooth isophase curves of two overlapping waves, projected across the formula field.
  const k = (index - 30) / 30;
  return Array.from({length:143},(_,i)=> {
    const t=i/142;
    const x=-120 + 1690*t;
    const mid=432 - t*180 + 119*Math.sin(2*Math.PI*(t*1.05-.22)) + 54*Math.sin(2*Math.PI*(t*1.64+.12));
    const spread=24 + 80*Math.exp(-Math.pow((t-.72)/.206,2)) + 41*Math.pow(Math.cos(Math.PI*t),2);
    const y=mid + k*spread + 42*Math.sin(Math.PI*k)*Math.sin(2*Math.PI*(t-.17));
    return `${i===0?"M":"L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

export function FormulaField() {
  return <div className="formula-field" aria-hidden="true">
    <div className="formula-light"/>
    <svg className="formula-waves" viewBox="0 0 1440 900" preserveAspectRatio="none" fill="none" focusable="false">
      <defs><linearGradient id="wb-spectrum" x1="0" x2="1" y1=".7" y2=".3">
        <stop stopColor="#3b81a8"/><stop offset=".30" stopColor="#75b7cd"/><stop offset=".57" stopColor="#78c8e1"/><stop offset=".76" stopColor="#e7d3a4"/><stop offset="1" stopColor="#bd965b"/>
      </linearGradient></defs>
      {Array.from({length:61},(_,i)=><path key={i} d={strand(i)} stroke="url(#wb-spectrum)" strokeWidth={i%6===0 ? 1.23 : .73} opacity={.24+.55*Math.pow(Math.cos((i-30)*.05),2)}/>)}
    </svg>
    <div className="formula-layers">
      {slots.map(({ pool, initial, x, y, size, depth, dx, dy }, index) => (
        <div key={index} className={`formula-slot formula-slot-${index}`} style={{
          left: `${x}%`, top: `${y}%`, "--eq-size": `${size}vw`, "--eq-strength": depth,
        } as CSSProperties}>
          <div className="formula-glyph" data-dx={dx} data-dy={dy} data-depth={depth}
            data-formula-pool={pool} data-formula-index={initial}
            dangerouslySetInnerHTML={{ __html: typeset[pool][initial] }} />
        </div>
      ))}
    </div>
    {Object.entries(typeset).map(([pool, entries]) => (
      <template key={pool} data-formula-library={pool}
        dangerouslySetInnerHTML={{ __html: entries.map(html => `<div>${html}</div>`).join("") }} />
    ))}
    <div className="formula-shade"/>
  </div>;
}

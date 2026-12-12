// Compare whole equalities. In the vector lesson cross products, dot products and
// multiplication are distinct operations, and the order of the factors is preserved.
const groupedSum = (term: string) => /[+-]/.test(term.slice(1)) ? `(${term})` : term;
const fraction = /\\(?:dfrac|tfrac|frac)\s*(?:\{([^{}]+)\}|([a-z0-9]))\s*(?:\{([^{}]+)\}|([a-z0-9]))/gi;

export function notation(input: string, vectors = false): string {
  let math = input.replace(/²/g, "^2").replace(/³/g, "^3").replace(/₂/g, "2").replace(/₁/g, "1").replace(/₀/g, "0")
    .normalize("NFKC").toLowerCase().replace(/[−–]/g, "-").replace(/[′’]/g, "'")
    .replace(/\\(?:left|right|displaystyle)\b/g, "").replace(/\\(?:quad|qquad)|\\[,;! ]/g, "")
    .replace(/\\(?:mathrm|text|operatorname|mathbf|vec|boldsymbol|bm|overrightarrow)\s*(?:\{([^{}]+)\}|\s+(\\[a-z]+|[a-z0-9]))/g, (_, grouped, single) => ` ${grouped ?? single} `)
    .replace(/\\(?:ddot\s*\{?x\}?)/g, "x''").replace(/ẍ/g, "x''")
    .replace(/\\dot\s*\{([lpr](?:_?[oz])?)\}/g, "d$1/dt")
    .replace(/\\(?:omega|varphi|phi|delta|tau|cos|sin|cdots|ldots|dots|int|sum|cdot|times|ne(?:q)?)(?![a-z])/gi, command => ({
      "\\omega": "ω", "\\varphi": "φ", "\\phi": "φ", "\\delta": "δ", "\\tau": "τ", "\\cos": "cos", "\\sin": "sin", "\\cdots": "…", "\\ldots": "…", "\\dots": "…",
      "\\int": "∫", "\\sum": "∑", "\\cdot": "·", "\\times": "×", "\\ne": "≠", "\\neq": "≠",
    })[command.toLowerCase()] ?? command)
    .replace(/(?:delta|∆)/g, "δ").replace(/omega/g, "ω").replace(/tau/g, "τ").replace(/(?:varphi|phi|ϕ)/g, "φ");
  if (vectors) {
    math = math.replace(/\b([rvpf])\s+x\s+([rvpf])\b/g, "$1×$2").replace(/[⨉⨯]/g, "×")
      .replace(/([fτ])_?(?:\{(?:合|外|合外|外力|合外力|net|ext)(?:[,，]o)?\}|合外?力?|net|ext)/g, "$1");
  }
  math = math.replace(/\s+/g, "").replace(vectors ? /\*/g : /[·×*]/g, "").replace(/\.{2,}|…+/g, "…")
    .replace(/([∑∫])_\{([^{}]+)\}\^(?:\{([^{}]+)\}|([a-z0-9]))/g, (_, sigil, lo, longHi, hi) => `${sigil}(${lo.replace("=", ":")}:${longHi ?? hi})`)
    .replace(/([_^])\{([^{}]+)\}/g, (_, op, term) => (op === "_" ? "" : "^") + groupedSum(term))
    .replace(/_([a-z0-9])/g, "$1");
  // All vector quantities in this problem use the same fixed reference point O.
  if (vectors) math = math.replace(/([lτ])o(?=dt|[^a-z]|$)/g, "$1");
  for (let i = 0; i < 6; i++) {
    const next = math.replace(fraction, (match, top, singleTop, bottom, singleBottom, offset: number) => {
      const numerator = top ?? singleTop;
      const denominator = bottom ?? singleBottom;
      const wrapped = /[+\-/]/.test(denominator) || /^\d+[a-z]/.test(denominator) ? `(${denominator})` : denominator;
      const quotient = `${groupedSum(numerator)}/${wrapped}`;
      const followingFactor = /^[a-zωφ(]/.test(math.slice(offset + match.length));
      return followingFactor && !/^\d+$/.test(numerator) ? `(${quotient})` : quotient;
    });
    if (next === math) break;
    math = next;
  }
  return math.replace(/\\sqrt\{([^{}]+)\}/g, "sqrt($1)").replace(/√\(([^()]*)\)/g, "sqrt($1)")
    .replace(/d\^2x\/dt\^2/g, "x''").replace(/\{([^{}]*)\}/g, "$1")
    .replace(/\$+/g, " ").replace(/⇒|→|=>/g, "，");
}

function pair(left: string, right: string) {
  return left < right ? `${left}=${right}` : `${right}=${left}`;
}

export function evidence(input: string, vectors = false) {
  const normalized = notation(input, vectors);
  const pairs = new Set<string>();
  let invalid = /(?:不是|并非|不成立|不等于|不正确|是错的|不能写成|≠(?!1)|!=)/.test(normalized);
  for (const chunk of normalized.match(/[a-z0-9ωφδτ∑∫…×·()=+\-/:'^.]+/g) ?? []) {
    if (!chunk.includes("=")) continue;
    const sides = chunk.replace(/\.$/, "").split("=");
    if (sides.some(side => !side)) { invalid = true; continue; }
    for (let i = 1; i < sides.length; i++) pairs.add(pair(sides[i - 1], sides[i]));
  }
  return { pairs, invalid };
}

export function equationKey(equation: string, vectors = false) {
  const [left, right] = notation(equation, vectors).split("=");
  return pair(left, right);
}

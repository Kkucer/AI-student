export type Reading = { title: string; body: string; cue: RegExp; explanation: string };
export type ConceptLesson = {
  title: string;
  subject: string;
  aliases: string[];
  prerequisites: string[];
  links: string[];
  sections: Reading[];
  suggestions: string[];
  /** Every pattern in one criterion must have evidence in the submitted restatement. */
  criteria: { label: string; evidence: RegExp[] }[];
  mistakes: { pattern: RegExp; comment: string; reversedCrossProduct?: boolean }[];
};
export const lessonLinks: Record<string, string[]> = {
  "angular-momentum": ["叉积", "力矩", "角动量守恒"],
  "geometric-series": ["公比", "错位相减", "数列"],
  "simple-harmonic": ["胡克定律", "角频率", "导数"],
};
const md = String.raw;
export const mainConcepts: Record<string, ConceptLesson> = {
  "angular-momentum": {
    title:"角动量定理",subject:"物理",aliases:["角动量定理","角动量守恒","角动量","角冲量","angular momentum"], prerequisites:["向量","叉积","动量","力矩"], links:lessonLinks["angular-momentum"],
    sections:[
      {title:"同一质点可以有不同的角动量",body:md`在惯性系内选定固定点 $O$，从 $O$ 向质点画出位矢 $\mathbf r$，质点动量为 $\mathbf p=m\mathbf v$。关于 $O$ 的角动量定义为 $\mathbf L_O=\mathbf r\times\mathbf p$。它描述质点绕这个点的运动状态，方向由右手定则确定。换一个参考点，位矢随之改变。`,cue:/定义|参考点|固定点|方向|叉[乘积]|参考系|右手/,explanation:md`让同一小球沿直线运动。取直线上的点为原点时位矢与动量共线，角动量为零；取线外一点时，角动量的大小等于动量大小乘原点到直线的垂直距离。`},
      {title:"力矩给出变化率",body:md`对角动量按时间求导。因 $O$ 固定，有 $d\mathbf r/dt=\mathbf v$。叉积的导数包含两项，第一项 $\mathbf v\times\mathbf p$ 因平行而为零，第二项为 $\mathbf r\times\mathbf F_{\rm 合}$。所以关于同一点的合外力矩满足 $\boldsymbol\tau_O=d\mathbf L_O/dt$。力矩可以改变角动量的大小，也可以改变它的方向。`,cue:/合外力矩|力矩|变化率|导数|为什么|平行/,explanation:md`若力矩与角动量垂直，短时间增量 $d\mathbf L_O=\boldsymbol\tau_O\,dt$ 指向侧面。它首先改变矢量方向。恒质量质点满足 $\mathbf p=m\mathbf v$，这使求导时的 $\mathbf v\times\mathbf p$ 消失。`},
      {title:"从角冲量到守恒",body:md`在一段时间内累加力矩，就得到角冲量 $\int_{t_1}^{t_2}\boldsymbol\tau_O\,dt=\Delta\mathbf L_O$。若这段时间内合外力矩始终为零，角动量矢量始终保持不变。沿径向的拉力经过参考点，力臂为零；即使小球所受合力不为零，它关于该点的角动量也能守恒。`,cue:/角冲量|累加|积分|守恒|为零|径向|拉力/,explanation:md`把绳子的一端固定在 O 点。绳的拉力沿半径，力矩为零。只要其他力对 O 的总力矩也为零，球的动量仍会变向，关于 O 的角动量却保持恒定。`},
    ],suggestions:["为什么必须指定参考点？","合力不为零时角动量也能守恒吗？","力矩怎样改变角动量的方向？"],
    criteria:[{label:"说明角动量相对于某个参考点，并给出位矢与动量的叉积。",evidence:[/参考点|固定点|关于.{0,5}[oO点轴]|原点|l_?o\s*=/i,/叉[积乘]|[rR].{0,12}[×✕].{0,12}[pP]|\\times/]},{label:"说明关于同一点的合外力矩等于角动量的时间变化率。",evidence:[/合(?:外)?力矩|τ|\\tau|外力矩.{0,5}(?:和|总和)/,/变化率|时间导数|对时间求导|导数|d[lL].{0,12}\/dt|\\frac\{?d|\\dot/]},{label:"给出合外力矩为零时角动量守恒的条件和结论。",evidence:[/(?:力矩|τ).{0,14}(?:为零|为0|等于零|等于0|是零|=0|为\s*0)|零(?:合)?外力矩/,/守恒|保持(?:恒定|不变)|不变/]}],
    mistakes:[{pattern:/角动量(?:是|为|属于)(?:一个)?标量/,comment:"角动量是矢量，需要同时指定大小和方向。"},{pattern:/(?:角动量|L(?:_?[Oo])?)\s*(?:等于|为|[=＝])\s*(?:动量(?:与位矢的叉积|叉乘位矢)|(?:\\(?:vec|mathbf)\s*\{?p\}?|p)\s*(?:×|✕|\\times)\s*(?:\\(?:vec|mathbf)\s*\{?r\}?|r))/i,comment:"将位矢放在叉号左侧。交换两个因子会使角动量反向。",reversedCrossProduct:true},{pattern:/角动量守恒的必要条件是合力为零|角动量守恒(?:一定)?要求合力为零/,comment:"角动量守恒要求关于选定点的合外力矩为零。径向力可以非零。"},{pattern:/角动量(?:的大小和方向|的大小)?(?:与|和)(?:所选的?)?(?:参考点|取点|原点)无关/,comment:"角动量由相对选定参考点的位矢和动量共同确定；改变参考点可能改变角动量。"},{pattern:/合外力矩(?:为零|等于零)[时，,\s]*(?:物体的?)?角动量(?:就|也|一定)?(?:为零|等于零)/,comment:"合外力矩为零保证角动量维持初值，初值可以不为零。"}],
  },
  "geometric-series": {
    title:"等比数列求和",subject:"数学",aliases:["等比数列求和","等比数列","等比级数","geometric series"],prerequisites:["数列","公比","错位相减"],links:lessonLinks["geometric-series"],
    sections:[{title:"每一步都乘同一个数",body:md`首项为 $a_1$，后项等于前项乘固定的公比 $q$，故第 $k$ 项为 $a_k=a_1q^{k-1}$。例如 $3,6,12,24$ 的相邻两项比值都是 2。有限个连续项相加，记为 $S_n=a_1+\cdots+a_1q^{n-1}$。`,cue:/定义|几何|比值|通项|首项|指数/,explanation:md`从第一项到第 $k$ 项一共乘了 $k-1$ 次公比。例如第四项是 $3\times2^3=24$。`},{title:"让中间项成对消去",body:md`把原和式乘以 $q$，每一项就变成下一项。将 $S_n$ 与 $qS_n$ 两行对齐，相减后中间项消去，留下 $(1-q)S_n=a_1-a_1q^n$。当 $q\ne1$ 时，得到 $S_n=a_1(1-q^n)/(1-q)$。`,cue:/错位|相减|乘以|抵消|消去|对齐|为什么/,explanation:md`取 $1+2+4+8=15$。乘以 2 得 $2+4+8+16=30$。两行相减以后中间的 $2,4,8$ 成对消去，仅剩 $1-16$。`},{title:"单独处理公比为一",body:md`公比 $q=1$ 时，每一项都等于首项，直接得到 $S_n=na_1$。一般商式的分母 $1-q$ 在这里为零。若讨论无穷多项并且首项非零，还要另行检查 $|q|<1$ 的收敛条件。`,cue:/分母|特例|公比.*1|等于一|收敛|无穷/,explanation:md`公比为 1、首项为 3、项数为 4 时，四项的和是 12。若求无穷和，当 $|q|<1$ 时才有 $q^n\to0$。`}],
    suggestions:["为什么乘以公比后要相减？","公比为 1 时怎么求和？","有限和与无穷和的条件有什么区别？"],
    criteria:[{label:"说明后一项等于前一项乘固定公比。",evidence:[/固定|恒定|相同|同一|常数|公比/,/相邻|后一项|后项|前一项|前项|a_?\{?k\+1|通项/]},{label:"说明同乘公比使两行错位，可通过相减消去中间项。",evidence:[/错位|对齐|移.{0,3}一项|每一项.{0,6}下一项/,/相减|消去|抵消|抵销/]},{label:"单独说明公比等于 1 时的有限和。",evidence:[/q\s*[=＝]\s*1|公比.{0,6}[1一]/i,/n\s*(?:[×*]\s*)?a_?1|首项.{0,6}项数|项数.{0,6}首项|每项(?:都)?(?:是|为|等于)首项/i]}],
    mistakes:[{pattern:/等比数列.{0,5}相邻两项(?:的)?差(?:值)?(?:相同|恒定|不变)/,comment:"相邻两项的比值恒定。相邻项的差恒定是等差数列的特征。"},{pattern:/(?:公比(?:等于|为)|q\s*=\s*)1[时，,\s]*(?:仍|也|还|仍然)?(?:可|能|要)(?:以)?(?:直接)?(?:除以|套用商式|套用一般公式)(?:\s*1\s*[-−]\s*q)?/i,comment:"此处分母为零，应把 n 个相同的首项直接相加。"},{pattern:/(?:公比(?:等于|为)|q\s*=\s*)1[时，,\s]*(?:前n项和|和|S_n)(?:为|等于|=)0/i,comment:"每一项等于首项，总和是项数乘首项。"}],
  },
  "simple-harmonic": {
    title:"简谐振动",subject:"物理",aliases:["简谐振动位移公式","简谐振动","简谐运动","简谐","弹簧振子","simple harmonic motion"],prerequisites:["胡克定律","角频率","导数"],links:lessonLinks["simple-harmonic"],
    sections:[{title:"位移从平衡位置算起",body:md`以平衡位置为原点，位移 $x$ 带有正负号。简谐振动的加速度满足 $a=-\omega^2x$。加速度大小与位移大小成正比，方向指向平衡位置。理想弹簧振子满足 $F=-kx$，因此 $\omega=\sqrt{k/m}$。`,cue:/回复|负号|方向|平衡位置|原点|受力/,explanation:"把振子拉到原点右侧再松手，此时位移为正，加速度为负。穿过原点后位移变负，加速度随之变正。"},{title:"同一正弦形状可以从不同状态开始",body:md`运动方程 $\ddot x+\omega^2 x=0$ 的通解可写为 $x(t)=A\cos(\omega t+\varphi)$。振幅 $A$ 是最大位移的大小，初相位 $\varphi$ 记录计时起点所处的阶段。初始位移和初始速度共同确定这两个常数。`,cue:/振幅|初相|初始|通解|正弦|余弦/,explanation:"从右端点由静止释放时，可令初相位为零。从原点向右出发时，可用正弦函数表示同一个频率的振动。"},{title:"一个周期内速度和加速度怎样变",body:md`周期为 $T=2\pi/\omega$。经过平衡位置时，加速度为零、速率最大；到达端点时，速度为零、加速度大小最大。理想小振幅弹簧振子的周期取决于 $m$ 和 $k$，不依赖振幅。`,cue:/端点|速度|加速度|周期|频率/,explanation:"经过平衡位置的一瞬间，回复力为零，但物体具有速度，会继续穿过原点。到达端点时速度为零，回复力却会使物体折返。"}],
    suggestions:["负号怎样决定回复力方向？","为什么经过平衡位置时速率最大？","给定初始状态怎样确定振幅和初相位？"],
    criteria:[{label:"说明相对平衡位置的位移与加速度的线性回复关系。",evidence:[/平衡位置|平衡点|平衡处/,/成正比|正比|a\s*=\s*[-−]|F\s*=\s*[-−]|线性|胡克/i,/反向|方向相反|指向|负号|a\s*=\s*[-−]|F\s*=\s*[-−]/i]},{label:"说明位移随时间的正弦或余弦规律。",evidence:[/正弦|余弦|cos|sin|正余弦/i]},{label:"区分经过平衡位置和到达端点时的速度。",evidence:[/(?:平衡[点处]|平衡位置).{0,24}(?:速率|速度).{0,5}最大/,/(?:端点|极端|最大位移|振幅处).{0,22}(?:速度|速率).{0,7}(?:零|0)/]}],
    mistakes:[{pattern:/(?:回复力|加速度)(?:的方向)?与位移(?:的)?方向相同|(?:回复力|加速度)与位移同向/,comment:"回复力指向平衡位置，方向与位移相反。"},{pattern:/(?:平衡位置|平衡点)[处时的，,\s]*(?:物体的?)?(?:速度|速率)(?:为零|等于零|为0)/,comment:"非零振幅的简谐运动经过平衡位置时速率最大，此刻为零的是加速度。"},{pattern:/端点[处时的，,\s]*(?:速率|速度)(?:达到)?最大/,comment:"振子在端点折返，瞬时速度为零。"}],
  },
};

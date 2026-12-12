import type { ConceptLesson } from "./concept-lessons";

// Each short prerequisite lesson has its own worked situation, follow-up and grading evidence.
type Foundation = {
  id: string; title: string; subject: string; aliases: string[]; parents: string[]; links: string[];
  definition: string; example: string; application: string; question: string;
  evidence: [RegExp, string][]; mistake: [RegExp, string];
};
const m = String.raw;
const foundations: Foundation[] = [
  { id:"vectors",title:"向量",subject:"数学",aliases:["矢量","vector"],parents:[],links:["位移","叉积","动量"],
    definition:"向量同时具有大小和方向。把箭头的长度按比例换算成大小，用箭头朝向表示方向。固定坐标基后，也可以用分量表示同一向量。",example:m`先向东走 3 米，再向北走 4 米。两段位移首尾相接，总位移从起点指向终点，分量为 $(3,4)$ 米，大小为 5 米。`,application:"把多个力分解到同一组坐标轴上，各方向分量分别相加，就能恢复合力的方向和大小。",question:"为什么两段位移的大小不能总是直接相加？",evidence:[[/大小|模长|长度/,"说明箭头大小的意义。"],[/方向|朝向/,"说明向量还需要方向。"]],mistake:[/向量只(?:需要|有|取决于)大小/,"向量还需要方向来确定。"] },
  {id:"cross-product",title:"叉积",subject:"数学",aliases:["叉乘","向量积","cross product"],parents:["向量"],links:["力矩","角动量定理"],
    definition:m`在三维空间里，$\mathbf a\times\mathbf b$ 是一个垂直于两向量所在平面的向量，大小为 $|\mathbf a||\mathbf b|\sin\theta$。用右手四指从第一向量卷向第二向量，拇指给出其方向。`,example:m`按右手系的基矢，$\mathbf e_x\times\mathbf e_y=\mathbf e_z$。反过来，$\mathbf e_y\times\mathbf e_x=-\mathbf e_z$。两向量平行时，夹角的正弦为零。`,application:"拿扳手转螺母时，位矢从轴指向施力处。力的垂直分量通过叉积决定力矩。",question:"交换两个向量以后，结果为什么会翻转？",evidence:[[/垂直|法向|右手/,"写出叉积方向的确定方法。"],[/反号|相反|翻转|反对称|平行.{0,12}零|sin|正弦/,"说明交换、平行或夹角对叉积的影响。"]],mistake:[/叉积(?:是|为)(?:一个)?标量|叉积(?:满足|具有)交换律/,"叉积的结果为向量，交换因子会反号。"]},
  {id:"momentum",title:"动量",subject:"物理",aliases:["线动量","linear momentum"],parents:["向量"],links:["冲量","角动量定理"],
    definition:m`经典力学中质点的动量为 $\mathbf p=m\mathbf v$，单位为 $\mathrm{kg\,m/s}$。质量为正时动量方向与速度一致。`,example:"一辆质量 2 千克的小车以每秒 3 米向右运动，动量为每秒 6 千克米向右。以相同速率折返时，动量的方向翻转。",application:m`合外力的冲量等于动量变化。若合外力恒定，$\Delta\mathbf p=\mathbf F_{\rm 合}\Delta t$。`,question:"速率相同的折返运动有动量变化吗？",evidence:[[/质量.{0,8}(?:与|乘|和).{0,6}速度|p\s*=\s*m\s*v/i,"说明动量等于质量乘速度。"],[/同向|方向|矢量|向量/,"说明动量的方向。"]],mistake:[/动量(?:是|为)(?:一个)?标量|动量方向与速度(?:方向)?相反/,"动量与速度同向，是矢量。"]},
  {id:"torque",title:"力矩",subject:"物理",aliases:["合外力矩","重力矩","转矩","torque"],parents:["向量","叉积"],links:["角动量定理"],
    definition:m`关于点 $O$ 的力矩为 $\boldsymbol\tau_O=\mathbf r\times\mathbf F$，其中位矢从 $O$ 指向力的作用点。力矩大小等于力的大小乘以力臂，力臂为参考点到力的作用线的垂直距离。`,example:"用同样的力垂直推门，推门把手比推靠近铰链的位置产生更大的力矩。如果力的作用线通过铰链，关于铰链的力矩为零。",application:"多个力关于同一点的力矩按矢量相加。合外力矩给出角动量关于这一点的时间变化率。",question:"为什么推门时施力位置和方向都有影响？",evidence:[[/参考点|关于.{0,6}[点oO轴]|转轴|支点/,"注明计算关于哪个点或轴。"],[/叉[积乘]|垂直距离|力臂|[rR].{0,10}[×✕].{0,8}[Ff]|\\times/,"用力臂或叉积说明力矩。"]],mistake:[/力臂(?:就是|等于)(?:参考点|支点)到作用点的距离/,"力臂取参考点到力的作用线的垂直距离。"]},
  {id:"derivative",title:"导数",subject:"数学",aliases:["变化率","瞬时变化率","derivative"],parents:[],links:["速度","角动量定理","简谐振动"],
    definition:m`当自变量从 $x$ 变到 $x+h$ 时，差商 $[f(x+h)-f(x)]/h$ 表示区间上的平均变化率。若 $h\to0$ 时该差商趋向同一有限值，就得到 $f'(x)$，即这一点的瞬时变化率。`,example:m`取 $f(x)=x^2$。在 $x=3$ 处差商为 $6+h$，所以 $f'(3)=6$。在这一点附近，自变量的小增量 $h$ 引起的函数增量约为 $6h$。`,application:"位移对时间的导数是速度。图像上，导数是该点切线的斜率。",question:"平均变化率怎样变成某一点的瞬时变化率？",evidence:[[/极限|趋于|趋近|趋向|趋零|无限小|→\s*0/,"说明差商怎样取极限。"],[/变化率|斜率|差商/,"说明导数表示瞬时变化率或切线斜率。"]],mistake:[/导数(?:就)?(?:是|等于)函数值|直接(?:让|把)分母(?:为|取为|置为)零/,"差商在非零增量上计算，再取增量趋于零时的极限。"]},
  {id:"hookes-law",title:"胡克定律",subject:"物理",aliases:["胡克","弹性力定律","hooke"],parents:[],links:["简谐振动","回复力"],
    definition:m`在线性弹性范围内，理想弹簧受到拉伸或压缩时，弹力大小与形变量大小成正比。在一维情况下，按形变方向取正，弹力分量为 $F=-kx$，$k$ 是劲度系数。`,example:"劲度系数为每米 100 牛的弹簧向右伸长 2 厘米，对末端物体施加的力为 2 牛向左。将伸长量加倍，在线性范围内力也加倍。",application:"用胡克定律写理想振子的回复力，再代入牛顿第二定律，就能建立简谐振动的运动方程。",question:"表达式中的负号怎样对应弹簧的行为？",evidence:[[/线性|弹性范围|弹性限度/,"说明胡克定律的适用范围。"],[/成正比|正比|F\s*=\s*[-−]\s*k\s*x/i,"说明弹力与形变量的关系。"]],mistake:[/弹力与形变(?:的)?方向相同|任意形变都(?:满足|遵循)胡克定律/,"在线性弹性范围内，弹力沿恢复原长的方向。"]},
  {id:"angular-frequency",title:"角频率",subject:"物理",aliases:["角频率","圆频率","angular frequency"],parents:[],links:["周期","简谐振动"],
    definition:m`角频率 $\omega$ 表示相位随时间的变化率，单位为弧度每秒。匀速相位每增加 $2\pi$ 就完成一个周期，因此 $\omega=2\pi f=2\pi/T$。`,example:m`振子每秒完成 3 个周期，$f=3\,\mathrm{Hz}$，相位每秒增加 $6\pi$ 弧度。`,application:m`在 $x=A\cos(\omega t+\varphi)$ 中，角频率决定曲线沿时间轴展开的疏密。`,question:"给出频率以后怎样算出角频率？",evidence:[[/相位|弧度/,"说明角频率对应相位的变化。"],[/2\s*(?:π|\\pi)|两倍圆周率|一周.{0,7}2π/,"说明角频率与普通频率或周期的关系。"]],mistake:[/角频率(?:与|和)频率(?:的)?(?:数值)?相等|ω\s*=\s*1\s*\/\s*T\b/,"一个周期对应 2π 弧度，角频率为 2π/T。"]},
  {id:"sequence",title:"数列",subject:"数学",aliases:["sequence"],parents:[],links:["公比","等比数列求和"],
    definition:m`数列是按序号排列的一列数。第 $n$ 项记作 $a_n$。把正整数序号映射到对应数值，就能用函数的眼光看数列。`,example:m`数列 $2,4,6,8,\ldots$ 满足 $a_n=2n$。第四项是 8，前四项和是 20。项的序号与项的数值承担不同的作用。`,application:"通项直接给出指定位置的数值，递推式描述怎样从已有项得到下一项。",question:"第四项与前四项和有什么区别？",evidence:[[/序号|次序|顺序|位置|有序/,"说明数列的顺序。"],[/项|正整数|对应的数/,"说明一个序号对应一项。"]],mistake:[/数列(?:中各项)?(?:的)?顺序(?:不重要|可以任意交换)|数列(?:中)?(?:不允许|不能)有重复/,"项的位置属于定义的一部分，不同位置也可以取相同的数值。"]},
  {id:"common-ratio",title:"公比",subject:"数学",aliases:["common ratio"],parents:["数列"],links:["错位相减","等比数列求和"],
    definition:m`对各项均不为零的等比数列，从第二项起，后一项与前一项的比值都是同一个常数，这个常数叫公比 $q$。也可以写为 $a_{k+1}=qa_k$。`,example:"在 2、−6、18、−54 中，−6 除以 2、18 除以 −6 都得 −3。负公比使相邻项异号，公比绝对值为 3 使项的绝对值逐次变为原来的三倍。",application:"先由相邻两项求公比，再用公比推下一项。利用同一乘数也能将求和式错开一项。",question:"负公比怎样影响数列各项？",evidence:[[/比值|相除|除以|比|乘以|乘上/,"写出相邻两项怎样联系。"],[/常数|固定|不变|相等|同一|相同/,"说明这个关系对每一对相邻项都相同。"]],mistake:[/公比(?:是|等于|就是)相邻两项(?:的)?差(?:值)?/,"用后一项除以前一项求公比。"]},
  {id:"index-shift",title:"错位相减",subject:"数学",aliases:["错位求和","错位相减法"],parents:["数列","公比"],links:["等比数列求和"],
    definition:"把一个有限和式变换为项的位置错开一格的新和式，使共同项可以逐一配对。对两个等式相减，消去共同项或把求和的复杂度降低。",example:m`取 $S=1+3+9+27$，则 $3S=3+9+27+81$。用第一式减第二式，得到 $-2S=1-81$，所以 $S=40$。`,application:"处理等比数列时同乘公比就会移位。先对齐幂次，再从首端和尾端收集两行没有配对的项。",question:"怎样确定相减后还要留下哪些项？",evidence:[[/移位|错位|错开|对齐|下一项/,"说明怎样得到错开一项的两行。"],[/相减|抵消|消去|抵销/,"说明相减后中间项的去向。"]],mistake:[/相减后(?:所有项|包括首尾的项)都(?:能)?(?:抵消|消去)/,"写出两端的幂次，保留没有对应项的首、尾项。"]},
];
export const foundationLessons: Record<string, ConceptLesson> = Object.fromEntries(foundations.map(f => [f.id, {
  title:f.title, subject:f.subject,aliases:[f.title,...f.aliases],prerequisites:f.parents,links:f.links,
  sections:[{title:`理解${f.title}`,body:f.definition,cue:/含义|意思|定义|是什么|解释/,explanation:f.example},{title:"用一个例子检验",body:f.example,cue:/例如|举例|例子|怎样|为什么|如何/,explanation:f.definition},{title:"在推导中应用",body:f.application,cue:/应用|联系|使用/,explanation:f.application}],
  suggestions:[f.question,`怎样在推导中使用${f.title}？`],criteria:f.evidence.map(([pattern,label])=>({label,evidence:[pattern]})),mistakes:[{pattern:f.mistake[0],comment:f.mistake[1]}],
} satisfies ConceptLesson]));

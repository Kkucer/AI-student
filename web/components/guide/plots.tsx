"use client";

import { useId, useState, type ReactNode } from "react";
import { InlineMath } from "@/components/inline-math";
import { action, normalizedFlux, oscillator, stretch, trialPath, uniformError, type ExampleKey } from "@/lib/whyboard/illustrations";

const fixed=(value:number)=>Math.abs(value)<.00001 ? "0" : Number(value.toFixed(3)).toString();
const samples=(count:number,point:(fraction:number)=>[number,number])=>
  Array.from({length:count+1},(_,i)=>point(i/count).join(",")).join(" ");

function Slider({label,value,min,max,step,set,unit=""}:{
  label:string;value:number;min:number;max:number;step:number;set:(n:number)=>void;unit?:string;
}){
  const id=useId();
  return <div className="wv-slider"><label htmlFor={id}>{label}</label><output htmlFor={id} aria-hidden>{fixed(value)}{unit}</output>
    <input id={id} type="range" min={min} max={max} step={step} value={value}
      aria-valuetext={fixed(value)+unit} onChange={event=>set(event.target.valueAsNumber)}/>
  </div>;
}

function Plot({label,diagram,controls,math,children}:{
  label:string;diagram:ReactNode;controls:ReactNode;math:string;children:ReactNode;
}){
  return <figure className="wv-figure">
    <svg viewBox="0 0 420 232" role="img" aria-label={label} className="wv-plot">{diagram}</svg>
    <div className="wv-controls">{controls}</div>
    <figcaption><div className="wv-formula"><InlineMath text={math}/></div>
      <p>{children}</p></figcaption>
  </figure>;
}

function Axes({x,y,h,v}:{x:number;y:number;h:string;v:string}){
  return <g className="wv-axes">
    <path d={"M18 "+y+" H402 m-6 -4 l6 4 -6 4 M"+x+" 213 V17 m-4 6 l4 -6 4 6"}/>
    <text x={402} y={y-10} textAnchor="end">{h}</text>
    <text x={x+10} y={22}>{v}</text>
  </g>;
}

function Arrow({x,y,dx,dy,alt=false}:{x:number;y:number;dx:number;dy:number;alt?:boolean}){
  const length=Math.hypot(dx,dy);
  const tip=Math.min(8,length*.32);
  if(!length)return null;
  return <g className={alt?"wv-alt-arrow":"wv-arrow"} transform={"translate("+x+" "+y+") rotate("+Math.atan2(dy,dx)*180/Math.PI+")"}>
    <path d={"M0 0 H"+(length-tip/2)} stroke="currentColor" strokeWidth="2.2" strokeDasharray={alt?"5 4":undefined}/>
    <path d={"M"+length+" 0 l"+(-tip)+" "+(-tip*.54)+" v"+(tip*1.08)+" Z"} fill="currentColor"/>
  </g>;
}

function Matrix(){
  const [degrees,setDegrees]=useState(40);
  const [scale,setScale]=useState(1.8);
  const {x,y,tx,ty,parallel}=stretch(degrees,scale);
  const status=scale===1 ? "变换是恒等映射，每个非零向量都是特征向量。" :
    parallel ? "两根箭头在同一直线上。这个方向被保留，它是一个特征方向。" :
    "变换后方向改变了。把角度调到 0° 或 90°，观察哪个分量不再影响方向。";
  return <Plot label={"横向伸缩 "+scale+" 倍，向量角度 "+degrees+" 度。"+status}
    math={"$A=\\operatorname{diag}("+fixed(scale)+",1)$，$Av=("+fixed(tx)+", "+fixed(ty)+")$"}
    diagram={<>
      <Axes x={210} y={116} h="x" v="y"/>
      <circle cx={210} cy={116} r={72} className="wv-dash"/>
      <ellipse cx={210} cy={116} rx={72*scale} ry={72} className="wv-shape"/>
      <Arrow x={210} y={116} dx={72*tx} dy={-72*ty}/>
      <Arrow x={210} y={116} dx={72*x} dy={-72*y} alt/>
      <text x={23} y={23} className="wv-origin-text">虚线 v</text>
      <text x={397} y={23} className="wv-main-text" textAnchor="end">实线 Av</text>
    </>}
    controls={<>
      <Slider label="向量角度" value={degrees} min={0} max={180} step={5} unit="°" set={setDegrees}/>
      <Slider label="横向伸缩" value={scale} min={.4} max={2.4} step={.1} set={setScale}/>
    </>}>{status}</Plot>;
}

function Convergence(){
  const [n,setN]=useState(12);
  const [a,setA]=useState(1);
  const x=(p:number)=>43+p*339;
  const y=(v:number)=>194-v*157;
  const error=uniformError(n,a);
  const bound=Number(error.toPrecision(3)).toString();
  return <Plot label={"幂函数，指数 "+n+"，区间右端点 "+a+"，误差上确界为 "+bound}
    math={"$f_n(x)=x^{"+n+"}$，$x\\in[0,"+fixed(a)+"]$"}
    diagram={<>
      <Axes x={43} y={194} h="x" v="f"/>
      <text x={32} y={42} textAnchor="end">1</text><text x={32} y={214} textAnchor="end">0</text>
      <text x={382} y={214} textAnchor="middle">1</text>
      <path d="M43 37 H382 V194" className="wv-guide"/>
      {a<1 && <path d={"M"+x(a)+" 36 V194"} className="wv-guide"/>}
      <polyline className="wv-faint" points={samples(200,f=>[x(f),y(f**n)])}/>
      <polyline className="wv-curve" points={samples(320,f=>[x(f*a),y((f*a)**n)])}/>
      <path d={"M43 194 H"+x(a)} className="wv-limit"/>
      {a===1 && <circle cx={382} cy={194} r={4.5} className="wv-hole"/>}
      <circle cx={x(a)} cy={y(error)} r={4.5} className="wv-dot"/>
      <text x={78} y={68} className="wv-main-text">误差上确界 {bound}</text>
      <text x={78} y={91} className="wv-origin-text">虚线为逐点极限</text>
    </>}
    controls={<>
      <Slider label="指数 n" value={n} min={1} max={100} step={1} set={setN}/>
      <Slider label="区间右端 a" value={a} min={.5} max={1} step={.01} set={setA}/>
    </>}>
    {a===1 ? "在 1 处极限为 1，其余点为 0。从左侧无限接近 1，误差可以任意接近 1，因此不一致收敛。" :
      <>当右端点固定且小于 1 时，最坏误差为 <InlineMath text="$a^n$"/>。增大 n，整个区间的误差都会趋于零。</>}
  </Plot>;
}

function Phase(){
  const [theta,setTheta]=useState(45);
  const [omega,setOmega]=useState(1.4);
  const {q,p,energy}=oscillator(theta,omega);
  return <Plot label={"质量和振幅取一，当前位移 "+fixed(q)+"，动量 "+fixed(p)+"，总能量 "+fixed(energy)}
    math={"$q=\\cos\\theta$，$p=-\\omega\\sin\\theta$，$E="+fixed(energy)+"$"}
    diagram={<>
      <Axes x={210} y={116} h="q" v="p"/>
      <ellipse cx={210} cy={116} rx={126} ry={45*omega} className="wv-shape"/>
      <path className="wv-guide" d={"M"+(210+126*q)+" 116 v"+(-45*p)+" H210"}/>
      <Arrow x={336} y={110} dx={0} dy={16}/>
      <circle className="wv-dot" cx={210+126*q} cy={116-45*p} r={5}/>
      <text x={22} y={24} className="wv-main-text">q = {fixed(q)}</text>
      <text x={395} y={24} className="wv-main-text" textAnchor="end">p = {fixed(p)}</text>
      <text x={342} y={136}>1</text><text x={199} y={76} textAnchor="end">1</text>
    </>}
    controls={<>
      <Slider label="相位 θ" value={theta} min={0} max={360} step={5} unit="°" set={setTheta}/>
      <Slider label="角频率 ω" value={omega} min={.4} max={2} step={.1} set={setOmega}/>
    </>}>质量和振幅都取 1。只改变相位，状态点沿同一条等能轨道运动。改变角频率，动量的最大值也会改变。</Plot>;
}

function Variation(){
  const [c,setC]=useState(.3);
  const x=(t:number)=>42+335*t;
  const y=(q:number)=>185-139*q;
  return <Plot label={"两端固定的自由质点，路径参数 "+fixed(c)+"，作用量 "+fixed(action(c))}
    math={"$q(t)=t+c\\sin(\\pi t)$，$S=\\frac12+\\frac{\\pi^2 c^2}{4}$"}
    diagram={<>
      <Axes x={42} y={185} h="t" v="q"/>
      <path d="M42 46 H377 V185" className="wv-guide"/>
      <path d="M42 185 L377 46" className="wv-dash"/>
      <polyline className="wv-curve" points={samples(120,t=>[x(t),y(trialPath(t,c))])}/>
      <circle className="wv-dot" cx={42} cy={185} r={4}/>
      <circle className="wv-dot" cx={377} cy={46} r={4}/>
      <text x={29} y={204}>0</text><text x={377} y={207} textAnchor="middle">1</text>
      <text x={29} y={52} textAnchor="end">1</text>
      <text x={68} y={30} className="wv-main-text">作用量 S = {fixed(action(c))}</text>
    </>}
    controls={<Slider label="路径扰动 c" value={c} min={-.5} max={.5} step={.025} set={setC}/>}>
    取单位质量的自由质点，起点和终点保持不变。{c===0 ?
    "直线路径在这族路径中使作用量最小。一般系统的驻值未必是最小值。" :
    "试试正负相同大小的扰动，再将 c 调到 0，比较作用量。"}
  </Plot>;
}

function Flux(){
  const [distance,setDistance]=useState(.4);
  const flux=normalizedFlux(distance);
  const result=flux===1 ? "球内" : flux===0 ? "球外" : "球面上";
  const point=210+94*distance;
  return <Plot label={"正点电荷位于"+result+"。箭头代表球面处的电场方向。"}
    math={flux===undefined ? "电荷在球面上，场在该点奇异" : "$\\Phi_E="+(flux ? "\\frac{q}{\\varepsilon_0}" : "0")+"$"}
    diagram={<>
      <circle cx={210} cy={116} r={94} className="wv-shape"/>
      <path d="M30 116 H390" className="wv-guide"/>
      {Array.from({length:20},(_,i)=>{
        const angle=Math.PI*i/10;
        const x=210+94*Math.cos(angle),y=116+94*Math.sin(angle);
        const r=Math.hypot(x-point,y-116);
        if(r<13)return null;
        return <Arrow key={i} x={x} y={y} dx={17*(x-point)/r} dy={17*(y-116)/r}
          alt={(x-point)*Math.cos(angle)+(y-116)*Math.sin(angle)<0}/>;
      })}
      <circle cx={point} cy={116} r={10} className="wv-dot"/>
      <path d={"M"+(point-5)+" 116 h10 M"+point+" 111 v10"} className="wv-plus"/>
      <text x={18} y={23} className="wv-main-text">{result}</text>
    </>}
    controls={<Slider label="电荷位置 x/R" value={distance} min={-1.7} max={1.7} step={.05} set={setDistance}/>}>
    图示球形高斯面的截面，箭头仅表示场的方向。{flux===1 ? "电荷在球内，平移电荷不会改变净通量。" :
      flux===0 ? "电荷在球外，局部场仍存在，穿入和穿出的通量相互抵消。" : "电荷恰好落在积分面上，先把它稍向内或向外移动再使用高斯定律。"}
  </Plot>;
}

const plots={matrix:Matrix,convergence:Convergence,phase:Phase,action:Variation,flux:Flux};
export function InteractivePlot({kind}:{kind:ExampleKey}){
  const Example=plots[kind];
  return <Example/>;
}

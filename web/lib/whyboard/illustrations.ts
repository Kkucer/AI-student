/** These are deliberately bounded, local teaching examples. Don't infer values
 * from arbitrary prose or evaluate model-written expressions. */
const examples=[
  ["matrix","线性变换与特征方向",/特征向量|特征方向|线性变换|矩阵变换|eigenvectors?|linear transform(?:ation)?/i],
  ["convergence","逐点收敛与一致收敛",/一致收敛|逐点收敛|点态收敛|(?:uniform|pointwise) convergence/i],
  ["phase","简谐振子的相轨迹",/相空间|相平面|相轨迹|简谐(?:振动|振子)|谐振子|phase (?:space|portrait)|harmonic oscillator/i],
  ["action","固定端点的路径变分",/最小作用量|作用量(?:原理|取|积分|泛函)|驻定作用|变分(?:法|方程|原理|问题)|欧拉.{0,3}拉格朗日|哈密顿原理|euler.{0,3}lagrange|stationary action/i],
  ["flux","高斯面与电通量",/电(?:场)?通量|高斯面|电场.{0,6}高斯定(?:理|律)|高斯定(?:理|律).{0,6}电(?:荷|场)|electric flux|gauss['’]s law/i],
] as const;

export type ExampleKey=typeof examples[number][0];
export function illustrations(primary:string,body:string){
  const matches=(text:string)=>examples.filter(([, ,pattern])=>pattern.test(text));
  const direct=matches(primary);
  return [...direct,...matches(body).filter(item=>!direct.includes(item))]
    .map(([key,title])=>({key,title}));
}

export function stretch(degrees:number,factor:number){
  const theta=degrees*Math.PI/180;
  const x=Math.cos(theta),y=Math.sin(theta);
  const parallel=Math.abs((factor-1)*x*y)<1e-9;
  return {x,y,tx:factor*x,ty:y,parallel};
}
export function uniformError(n:number,a:number){
  // At a=1 the pointwise limit is 1 only at x=1. The supremum is
  // approached from the left, not attained at the endpoint.
  return a<1 ? a**n : 1;
}
export function oscillator(degrees:number,omega:number){
  const theta=degrees*Math.PI/180;
  const q=Math.cos(theta),p=-omega*Math.sin(theta);
  return {q,p,energy:(p*p+omega*omega*q*q)/2};
}
export const trialPath=(t:number,c:number)=>t+c*Math.sin(Math.PI*t);
export const action=(c:number)=>.5+(Math.PI*c)**2/4;
export const normalizedFlux=(d:number)=>Math.abs(d)===1 ? undefined : Math.abs(d)<1 ? 1 : 0;

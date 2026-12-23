// Used only by the isolated learning-flow regressions.
export const branches = {nodes:[
  {title:"找到交叉项",lead:"把一个边长为 $x+3$ 的正方形沿两边的分界线切开。除了两块正方形，还会出现长方形。",
    prompt:"长方形一共贡献多少面积？",correct:"B",choices:[
      {label:"$3x$",reason:"这一项只算了一个长方形。再看看另一个方向。"},
      {label:"$6x$",reason:"两个长方形的面积分别是 $3x$，相加得到 $6x$。"},
      {label:"$9x$",reason:"每一块的长是 $x$，宽是 $3$。先数清有几块。"},
    ]},
  {title:"补出完整的平方",lead:"反过来，已知 $x^2+8x$，要找长方形的宽。两个长方形都以 $x$ 为长，总面积为 $8x$。",
    prompt:"缺少的正方形面积是多少？",correct:"C",choices:[
      {label:"$8$",reason:"这是两个长方形的宽之和，缺少的是一块正方形。"},
      {label:"$4$",reason:"宽是 $4$，还要由边长计算面积。"},
      {label:"$16$",reason:"边长为 $4$，面积为 $16$。所以 $x^2+8x+16=(x+4)^2$。"},
    ]},
]};

---
name: Whyboard
description: 面向数学与物理学习者的逐步推导工作台
colors:
  paper: '#0c1b22'
  ink: '#edf4f2'
  muted: '#b7c9cb'
  primary: '#a6dcea'
  completed: '#96d7b8'
  figure-ground: '#0b192a'
  surface: '#ecf6f826'
  action-ink: '#10232b'
typography:
  display:
    fontFamily: 'Geist, PingFang SC, Microsoft YaHei, system-ui, sans-serif'
    fontSize: 'clamp(44px, 5.1vw, 85px)'
    fontWeight: 570
    lineHeight: 1.14
  body:
    fontFamily: 'Geist, PingFang SC, Microsoft YaHei, system-ui, sans-serif'
    fontSize: '16px'
    lineHeight: 1.55
rounded:
  control: 24px
  step: 18px
  composer: 26px
  plate: 27px
spacing:
  control-gap: 12px
  mobile-edge: 16px
  page-edge: 'clamp(24px, 4.45vw, 84px)'
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.action-ink}'
    rounded: '{rounded.control}'
    padding: '10px 22px'
---

## Overview

金色丝带穿过贯穿全站的青墨色背景。数学和物理公式分层浮现、缓慢放大，下次浮现时随机换一条。栏目并列于右上角，按其排列顺序左右滑入。标题、书写与阅读区域叠放在这幅画面上。陀螺进动是角动量例题的独立互动演示。

## Colors

浅青标出当前操作和键盘焦点，暖金下划线标出选中的栏目。工作区、输入框和菜单使用比青墨背景更亮的半透明浅色底，背景公式和曲线仍可透出。图谱节点用白、绿、红、灰、金区分学习状态，并附状态文字。

## Typography

中英文混排使用本机中文黑体与本地托管的 Geist。演算、提示和追问里的公式统一由 KaTeX 渲染。

## Layout

各页共用左上返回首页的品牌标识和右上总导览。学习入口在同一个输入框内区分推导与概念。推导时左侧显示子结论，右侧书写；展开追问时路径退出，书写区和浮动对话并列。概念页把前置知识放在左侧，复述完成后的批注位于原文旁。

## Components

每步可在源码模式与实时阅览间切换。路径保留关键子结论，展开完整答案后可以对照逐步推导。概念复述中的批注与对应原句互相定位。减少动态效果设置使首页公式保持静止，手动播放由学习者控制。

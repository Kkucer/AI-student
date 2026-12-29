"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { companionAction } from "@/lib/companion";
import "./pair.css";

export default function Pair(){
  const [status,setStatus]=useState("等待配对");
  const [code,setCode]=useState("");
  const pairing=useRef<{port:number;secret:string}|null>(null);
  const socket=useRef<WebSocket|null>(null);
  useEffect(()=>{
    if(location.hostname!=="127.0.0.1" || window.top!==window)return;
    let active=true;
    function accept(fragment:string,embedded:boolean){
      const params=new URLSearchParams(fragment);
      const port=Number(params.get("port")),secret=params.get("token")||"";
      if(!active || !Number.isInteger(port) || port<1024 || port>65535 || !/^[a-f0-9]{64}$/.test(secret))return;
      pairing.current={port,secret};
      if(embedded)connect();
      else {
        history.replaceState(null,"",location.pathname);
        queueMicrotask(()=>setCode(secret.slice(-6).toUpperCase()));
      }
    }
    // Only the private workbench view has this handler. Browser links always require approval.
    const host=window as Window & {webkit?:{messageHandlers?:{readerSession?:{postMessage:(value:null)=>Promise<string>}}}};
    const reader=host.webkit?.messageHandlers?.readerSession;
    if(reader && !location.hash)void reader.postMessage(null).then(value=>accept(value,true)).catch(()=>setStatus("连接已断开"));
    else accept(location.hash.slice(1),false);
    const close=()=>socket.current?.close();
    window.addEventListener("pagehide",close);
    return ()=>{active=false;window.removeEventListener("pagehide",close);close();};
  },[]);
  function connect(){
    if(!pairing.current||socket.current)return;
    const {port,secret}=pairing.current;
    const ws=new WebSocket(`ws://127.0.0.1:${port}`,"whyboard-"+secret);
    const controller=new AbortController();
    socket.current=ws;
    setStatus("正在连接");
    ws.onopen=()=>setStatus("已连接桌面伴读");
    ws.onclose=()=>{controller.abort();setStatus("连接已断开");setCode("");socket.current=null;};
    ws.onmessage=async event=>{
      if(typeof event.data!=="string" || event.data.length>1_000_000){ws.close();return;}
      let id;
      try{
        const message=JSON.parse(event.data);
        id=message.id;
        const value=await companionAction(message.payload,controller.signal);
        if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({id,value}));
      }catch(error){
        if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({id,error:error instanceof Error?error.message:"请重试。"}));
      }
    };
  }
  const connected=status==="已连接桌面伴读";
  const desktop=process.env.NEXT_PUBLIC_WHYBOARD_DESKTOP==="1";
  return <section className="wb-wrap wb-pair">
    <h1 role="status">{code && !connected && status==="等待配对" ? "核对伴读配对码" : status}</h1>
    {connected ? <>
      <p>回到原文，按 ⌥⇧W 展开伴读。直接提问会发送当前屏幕识别出的文字，按 ⌥⇧S 可先框选范围。{desktop?"":"请保留此标签页，关闭即断开连接。"}</p>
      <div><Link className="wb-button" href="/library" target="_blank">主题笔记</Link>
        <Link className="wb-quiet-button" href="/map?view=review" target="_blank">每日复习</Link>
        <Link href="/settings" target="_blank">模型设置</Link>
        <button className="wb-quiet-button" onClick={()=>socket.current?.close()}>断开连接</button></div>
    </> : code ? <>
      <p>请确认你刚刚发起了连接，并核对伴读中显示的六位码。</p>
      <strong>{code}</strong>
      <p>连接后，伴读可以读取知识点名称和复习关联，保存你选择的记录。密钥留在 Whyboard。问 AI 和整理笔记可能计费。</p>
      <p>配对不会发送原文。没选原文时，输入问题按回车会发送当前屏幕识别出的文字。也可以先框选限定范围，或点「发送到 Whyboard」生成完整讲解。只有勾选「附框选图」并发送才会上传框内图片。</p>
      <button className="wb-button" onClick={connect} disabled={status==="正在连接"}>允许本次连接</button>
    </> : <p>请回到 Mac 上的伴读，输入问题后按回车重新连接。输入框为空时按 ⌥↑ 可回看本机记录。</p>}
  </section>;
}

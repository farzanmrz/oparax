'use client';
import {useRef,useState} from 'react';
import SendDraft from './send-draft';

const channels=[['email','email'],['linkedin','LinkedIn note']];

export default function ProspectOutreach({agent,lead,busy,onAction,onConversation,...sendProps}){
  const [channel,setChannel]=useState(''),[working,setWorking]=useState(''),[question,setQuestion]=useState('');
  const inFlight=useRef(false),attempts=useRef({});
  if(!agent||['stopped','replied'].includes(lead.status))return null;
  function copyFor(value){
    const content=value==='email'?'body':'linkedin';
    const draft=lead.reviewDrafts?.findLast(item=>item.botId===agent.id&&item[content]);
    return draft||((lead.botId===agent.id&&lead[content])?lead:null);
  }
  async function choose(value){
    if(inFlight.current)return;
    const existing=copyFor(value);
    setChannel(channel===value&&existing?'':value);
    setQuestion('');
    if(existing||sendProps.preview)return;
    const requestId=attempts.current[value]||crypto.randomUUID();
    attempts.current[value]=requestId;
    inFlight.current=true;setWorking(value);
    try{
      const updated=await onAction('prepareOutreach',{id:agent.id,prospectId:lead.id,channel:value,requestId});
      if(updated){
        delete attempts.current[value];
        const messages=updated.messages.filter(m=>m.botId===agent.id);
        const index=messages.findIndex(m=>m.role==='user'&&m.requestId===requestId);
        const reply=index>=0?messages[index+1]:null;
        if(reply?.details?.type==='clarification')setQuestion(reply.content);
      }
    }finally{setWorking('');inFlight.current=false;}
  }
  const current=channel&&copyFor(channel);
  return <div className="prospect-outreach" aria-label={'Outreach to '+lead.person}>
    <div className="controls">{channels.map(([value,label])=><button type="button" key={value} disabled={busy||!!working}
      aria-expanded={channel===value} onClick={()=>choose(value)}>{working===value?'Drafting…':(copyFor(value)?'Review ':'Draft ')+label}</button>)}</div>
    {current&&<SendDraft key={channel+'/'+(current.id||'initial')} {...sendProps} agent={agent} lead={lead} channel={channel}
      draft={current===lead?null:current} expanded/>}
    {question&&<p role="status">{question} <button type="button" onClick={onConversation}>Reply in conversation</button></p>}
    {channel&&!current&&sendProps.preview&&<a href="/">Sign in to draft outreach</a>}
  </div>;
}

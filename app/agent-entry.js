'use client';
import {useEffect,useRef,useState} from 'react';
import './agent-entry.css';

const draftKey='oparax.sales.signinBrief';
const sessionWindow=60*60*1000;
const emailDraftKey='oparax.sales.signinEmail';
const examples=[
  ['Find buyers','Find 50 footwear buyers at UK retailers. Verify each person’s current employer and LinkedIn profile.'],
  ['Research an account','Find the people responsible for buying leather at Barbour. Show me the sources for each match.']
];

function emailKey(email){return String(email||'').trim().toLowerCase();}
export function clearPendingBrief(){try{localStorage.removeItem(draftKey);}catch{}}
export function getPendingBrief(email){
  if(!emailKey(email))return '';
  try{
    const saved=JSON.parse(localStorage.getItem(draftKey)||'null');
    if(!saved)return '';
    if(saved.expires<Date.now()||saved.email!==emailKey(email)||typeof saved.text!=='string'){
      clearPendingBrief();
      return '';
    }
    return saved.text;
  }catch{return '';}
}
function bindBrief(text,email){
  if(!text.trim()){getPendingBrief(email);return;}
  try{localStorage.setItem(draftKey,JSON.stringify({text:text.trim(),email:emailKey(email),expires:Date.now()+sessionWindow}));}catch{}
}
function Arrow(){return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>;}

export default function AgentEntry({busy,ready,sent,notice,auth,login,logout,initialPage,signInRoute,pendingLink,confirmLink,requestNewLink,retryWorkspace}){
  const direct=['Prospects','Research','Business memory','Skills & connections','Billing'].includes(initialPage);
  const [step,setStep]=useState(direct?'signin':'brief');
  useEffect(()=>{if(direct)setStep('signin')},[direct]);
  const [brief,setBrief]=useState('');
  const input=useRef(null);
  const [email,setEmail]=useState(''),[wait,setWait]=useState(0);
  useEffect(()=>{try{setEmail(sessionStorage.getItem(emailDraftKey)||'')}catch{}},[]);
  useEffect(()=>{
    if(!sent?.retryAt||emailKey(email)!==emailKey(sent.email)){setWait(0);return;}
    const update=()=>setWait(Math.max(0,Math.ceil((sent.retryAt-Date.now())/1000)));
    update();
    const timer=setInterval(()=>{update();if(Date.now()>=sent.retryAt)clearInterval(timer)},1000);
    return ()=>clearInterval(timer);
  },[sent,email]);
  const signin=step==='signin'||signInRoute||sent||auth||pendingLink;
  const delivered=sent&&sent.delivery!=='limited';
  function submitEmail(event){
    try{sessionStorage.setItem(emailDraftKey,email.trim())}catch{}
    bindBrief(brief,email);
    return login(event);
  }
  function start(event){
    event.preventDefault();
    if(brief.trim())setStep('signin');
    else input.current?.focus();
  }
  return <main className="agent-entry">
    <header className="ae-nav"><a className="brand" href="/" aria-label="Oparax home"><span className="mark" aria-hidden="true"/>Oparax</a>
      {ready&&!signin&&<button className="ae-signin" onClick={()=>setStep('signin')}>Sign in <Arrow/></button>}
    </header>
    <section className="ae-stage">
      {!ready?<div className="ae-card ae-auth" role="status"><h1>Opening Oparax…</h1></div>:signin?<div className="ae-card ae-auth">
        <span className="ae-caption">OPARAX SALES BOTS</span>
        <h1>{pendingLink?'Confirm sign-in.':delivered?'Check your email.':auth?'Opening your workspace…':initialPage==='Prospects'?'Open your prospects.':initialPage==='Billing'?'Open workspace billing.':'Open your workspace.'}</h1>
        {pendingLink?<div className="ae-form">
          <p className="ae-desc">Continue to sign in to Oparax with this email link.</p>
          {notice}
          <button className="ae-submit primary" type="button" disabled={busy||!ready} onClick={confirmLink}>{busy?'Signing in…':'Continue to workspace'} <Arrow/></button>
          <button className="ae-link" type="button" disabled={busy} onClick={requestNewLink}>Request a new link</button>
        </div>:auth?<>{notice}{notice&&<button type="button" disabled={busy} onClick={retryWorkspace}>Retry opening workspace</button>}<button type="button" disabled={busy} onClick={logout}>Switch account</button></>:<>
          <p className="ae-desc">{delivered?<>{sent.delivery==='recent'?'A sign-in email was already requested for ':'We sent a sign-in link to '}<strong>{sent.email}</strong>. Open the latest email in your inbox or spam folder.</>:brief.trim()?'Sign in to take this brief into your workspace.':'Enter your email to sign in to Oparax.'}</p>
          {notice}
          {brief.trim()&&!sent&&<blockquote className="ae-quote">{brief}</blockquote>}
          <form onSubmit={submitEmail} className="ae-form">
            <label htmlFor="ae-email">Email address</label>
            <input id="ae-email" type="email" name="email" autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)} required placeholder="you@example.com" />
            <button className="ae-submit primary" disabled={busy||!ready||wait>0}>{busy?'Sending…':wait?'Request again in '+wait+'s':delivered?'Send another link':'Email me a sign-in link'} <Arrow/></button>
          </form>
          {!sent&&!direct&&!signInRoute&&<button type="button" className="ae-link" onClick={()=>setStep('brief')}>{brief.trim()?'Edit your brief':'Write a brief'}</button>}
        </>}
      </div>:<div className="ae-card">
        <span className="ae-caption"><span aria-hidden="true" className="ae-beacon"/>SALES BOTS</span>
        <h1>Create a<br/><em>sales bot.</em></h1>
        <p className="ae-desc">Give each bot an account or a market to cover. Choose where it searches, review the people it finds, and send outreach from its conversation.</p>
        <form className="ae-composer" onSubmit={start}>
          <textarea aria-label="Your sales research brief" ref={input} maxLength={2000} rows={3} placeholder="Find sourcing directors at UK footwear brands…" value={brief} onChange={e=>setBrief(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){start(e);}}}/>
          <div className="ae-controls"><span>New bot brief</span><button className="ae-continue primary" type="submit" disabled={!brief.trim()}>Set up bot <Arrow/></button></div>
        </form>
        <div className="ae-examples">{examples.map(([label,value])=><button key={label} type="button" onClick={()=>{setBrief(value);input.current?.focus();}}>{label}<span aria-hidden="true">↗</span></button>)}</div>
        {notice}
      </div>}
    </section>
    <footer className="ae-footer"><span className="ae-wordmark">Oparax</span><a href="/preview">Explore a sample bot <span aria-hidden="true">↗</span></a></footer>
  </main>;
}

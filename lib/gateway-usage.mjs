import {AsyncLocalStorage} from 'node:async_hooks';
import {createHmac,randomUUID} from 'node:crypto';
import {modelUsage} from './agent-models.mjs';
import {currentWorkspaceId,dbUrl,rpc,serviceKey} from './store.mjs';

const scopes=new AsyncLocalStorage();
const models=new Set(['spacexai/grok-4.7','spacexai/grok-4.3','openai/gpt-6.2-sol','openai/gpt-6.2-astra','alibaba/qwen3.8-27b','perplexity/sonar-pro']);
const tasks=new Set(['conversation','draft','planning','research','visual_review','visual_recovery','search_sonar','search_perplexity','search_exa','article_search','role_extraction']);
export const withGatewayScope=(context,fn)=>scopes.run(context,fn);
function knownModel(id) {
  if(models.has(id))return id;
  for(const model of models)if(model.split('/')[1]===id)return model;
  return null;
}
function opaqueRef(key,parts) {
  return key && parts.every(value=>typeof value==='string' && value.length>0 && value.length<180)
    ? createHmac('sha256',key).update(JSON.stringify(['oparax-model-usage-v1',...parts])).digest('hex').slice(0,32) : null;
}
// Preserve only typed accounting dimensions. Gateway payloads can contain customer
// prompts, search results, headers and provider error bodies. None belong in a ledger.
export async function recordGatewayUsage(value,route,outcome='response',deps={}) {
  const usage=modelUsage(value,route),scope=scopes.getStore()||{};
  const key=deps.key??serviceKey(),botId=scope.agentId||route.agentId;
  const metadata=value?.providerMetadata?.gateway||value?.provider_metadata?.gateway;
  const generationId=[metadata?.generationId,metadata?.gatewayGenerationId,value?.id].find(id=>typeof id==='string' && /^gen[_-][a-zA-Z0-9_-]{5,96}$/.test(id))||null;
  const entry={eventId:randomUUID(),at:usage.at,generationId,workspaceRef:opaqueRef(key,['workspace',currentWorkspaceId()]),botRef:opaqueRef(key,['bot',botId]),runRef:opaqueRef(key,['run',botId,scope.runId]),
    task:tasks.has(route.task)?route.task:'other',requestedModel:knownModel(route.modelId),modelId:knownModel(usage.modelId),
    outcome:['response','interrupted','failed'].includes(outcome)?outcome:'failed',inputTokens:usage.inputTokens??null,outputTokens:usage.outputTokens??null,
    billedUsd:usage.costBasis==='gateway'?usage.costUsd:null,estimatedTextUsd:usage.estimatedTextUsd??null};
  const log=deps.log||console.info;
  log(JSON.stringify({event:'oparax.gateway_usage',...entry}));
  const persist=deps.persist||(dbUrl()&&serviceKey() ? row=>rpc('outreach_model_usage_record',{entry:row},1800) : null);
  if(persist){
    try{await persist(entry);}
    catch {console.warn('Oparax model usage storage unavailable',entry.eventId);}
  }
  return usage;
}

// Each search path uses a single-step call with SDK retries off. Record each
// returned step (rather than totals) exactly once, before callers parse tool results.
export async function gatewaySearchGeneration(generate,options,modelId,task) {
  const route={modelId,task,preference:'auto'};
  let result;
  try {result=await generate(options);}
  catch(error) {await recordGatewayUsage({id:error?.generationId},route,'failed');throw error;}
  for(const step of result.steps?.length ? result.steps : [result]){
    await recordGatewayUsage({id:step.response?.id,model:step.response?.modelId,providerMetadata:step.providerMetadata,usage:step.usage},route);
  }
  return result;
}

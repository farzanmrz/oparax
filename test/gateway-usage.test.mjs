import test from 'node:test';
import assert from 'node:assert/strict';
import {gatewaySearchGeneration,recordGatewayUsage,withGatewayScope} from '../lib/gateway-usage.mjs';
import {withWorkspace} from '../lib/store.mjs';
import {modelUsage} from '../lib/agent-models.mjs';

const route={modelId:'spacexai/grok-4.7',task:'research',preference:'auto'};
const key='synthetic-accounting-key';
const uid='77d37f05-3911-46f8-8784-0b60de0491b9';
const bot='72e0e867-dde6-484f-8a5a-1b777f21b2af';

test('reports Gateway charge separately from text estimates, preserving nulls, real zero, and SDK token shapes',async()=>{
  const records=[];
  const deps={key,log:()=>{},persist:async e=>{records.push(e);}};
  const value={model:route.modelId,usage:{inputTokens:1000,outputTokens:20,cost:' '},providerMetadata:{gateway:{cost:false,marketCost:'0.0123'}}};
  assert.equal(modelUsage(value,route).costBasis,'estimated_standard_text');
  await recordGatewayUsage(value,route,'response',deps);
  await recordGatewayUsage({usage:{inputTokens:{total:10},outputTokens:{total:3},cost:'0'}},route,'response',deps);
  await recordGatewayUsage({providerMetadata:{gateway:{cost:'1.2e-5'}},usage:{cost:0.03}},route,'response',deps);
  await recordGatewayUsage({},route,'failed',deps);
  assert.deepEqual(records.map(r=>r.billedUsd),[null,0,0.000012,null]);
  assert.deepEqual(records.map(r=>r.estimatedTextUsd),[(1000*2+20*6)/1e6,(10*2+3*6)/1e6,null,null]);
  assert.deepEqual(records.map(r=>r.inputTokens),[1000,10,null,null]);
  assert.equal(new Set(records.map(r=>r.eventId)).size,4);
});

test('ledger logs identical sanitized dimensions to storage; bot/run scopes remain stable across concurrent calls',async()=>{
  const entries=[],logs=[];
  const deps={key,log:e=>logs.push(JSON.parse(e)),persist:async e=>{entries.push(e);}};
  const sensitive={model:'sensitive email@example.invalid',usage:{cost:'0.0023',prompt:'secret search'},
    providerMetadata:{gateway:{generationId:'gen_1234ABCDE',authorization:'secret key'}},response:{body:{prompt:'secret memory'}}};
  const send=(run,botId=bot)=>withWorkspace(uid,()=>withGatewayScope({agentId:botId,runId:run},()=>recordGatewayUsage(sensitive,route,'response',deps)));
  await Promise.all([send('run 1'),send('run 1'),send('run 2'),send('run 1','another bot')]);
  assert.equal(entries.length,4);assert.equal(logs.length,4);
  assert.equal(entries[0].runRef,entries[1].runRef);assert.notEqual(entries[0].runRef,entries[2].runRef);assert.notEqual(entries[0].botRef,entries[3].botRef);
  assert.equal(entries[0].workspaceRef,entries[3].workspaceRef);
  for(const dimension of ['workspaceRef','runRef','botRef'])assert.match(entries[0][dimension],/^[a-f0-9]{32}$/);
  assert.equal(entries[0].generationId,'gen_1234ABCDE');assert.equal(entries[0].modelId,null);
  assert.deepEqual(logs[0],{event:'oparax.gateway_usage',...entries[0]});
  assert.doesNotMatch(JSON.stringify(logs),/example\.invalid|secret |run 1|77d37f05|72e0e867/);
});

test('a failed accounting write preserves the generation result and emits no second usage event',async t=>{
  const logs=[];const warnings=t.mock.method(console,'warn',()=>{});
  const deps={key,log:v=>logs.push(v),persist:async()=>{throw Error('sensitive failure');}};
  const usage=await recordGatewayUsage({id:'token instead of a generation id',usage:{cost:'0.01'}},route,'response',deps);
  assert.equal(usage.costUsd,0.01);assert.equal(JSON.parse(logs[0]).generationId,null);
  assert.equal(logs.length,1);assert.equal(warnings.mock.callCount(),1);
  assert.doesNotMatch(JSON.stringify(warnings.mock.calls[0].arguments),/sensitive/);
});

test('SDK search logs each independent generation, does not double-count totals, and explicitly records unknown failed calls',async t=>{
  const records=[];t.mock.method(console,'info',line=>records.push(JSON.parse(line)));
  const first={usage:{inputTokens:120,outputTokens:6},response:{modelId:route.modelId},providerMetadata:{gateway:{cost:'0.001',generationId:'gen_search123'}}};
  const second={usage:{inputTokens:130,outputTokens:9},response:{modelId:route.modelId},providerMetadata:{gateway:{gatewayGenerationId:'gen_search456'}}};
  const result={steps:[first,second],totalUsage:{cost:99}};
  assert.equal(await gatewaySearchGeneration(async()=>result,{},route.modelId,'search_exa'),result);
  const error=Object.assign(Error('private brief'),{generationId:'gen_failed123'});
  await assert.rejects(gatewaySearchGeneration(async()=>{throw error;},{},'perplexity/sonar-pro','search_sonar'),{message:'private brief'});
  assert.equal(records.length,3);
  assert.deepEqual(records.map(r=>r.generationId),['gen_search123','gen_search456','gen_failed123']);
  assert.deepEqual(records.map(r=>r.billedUsd),[0.001,null,null]);
  assert.equal(records[2].outcome,'failed');assert.equal(records[2].estimatedTextUsd,null);
});

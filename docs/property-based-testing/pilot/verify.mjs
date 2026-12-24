// Read-only pilot verification. No TTGO field is evaluated as code.
import assert from 'node:assert/strict';
import {readFileSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolveLive} from './live.mjs';
import {starters,propertyBinding} from './starters.mjs';
import {propertyIdentities} from './lab/property-identity.mjs';
import adapter from './lab/adapter.cjs';
import subjects from './lab/subjects.cjs';

const file = name => fileURLToPath(new URL(name,import.meta.url));
const json = path => JSON.parse(readFileSync(path,'utf8'));
const record = name => json(file('record/'+name+'.json'));
const usage = 'Use --live <original-bindings.json> or --offline, followed optionally by --changed or --restored.';
const args = process.argv.slice(2);
const mode = args.shift();
assert(['--live','--offline'].includes(mode),usage);
const live = mode==='--live';
const input = live ? args.shift() : file('record/bindings.json');
assert(input?.trim() && !input.startsWith('--'),'An explicit nonempty live binding path is required. '+usage);
assert(args.length===0 || (args.length===1 && ['--changed','--restored'].includes(args[0])),usage);
const changed=args[0]==='--changed', restored=args[0]==='--restored';
console.log(live ? 'LIVE · local TTGO' : 'OFFLINE · saved responses only');
console.log('Bindings source',realpathSync(input));
const bindings=json(input);
assert(Array.isArray(bindings) && bindings.length===2,'Supply Event credit then Integer round trip in one array.');
const reference=record('bindings');
for (const [i,b] of bindings.entries()) {
    assert(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(b?.case_id),'Invalid case UUID');
    console.log(starters[i].name,b.case_id);
    assert.deepEqual(b,{...reference[i],case_id:b.case_id},'Use the two original unedited starters in order. Check both revisions and goal keys.');
}
assert.notEqual(bindings[0].case_id,bindings[1].case_id,'Expected two distinct cases.');
const intermediate={...record('goal-change').changed,case_id:bindings[0].case_id};
const requested=(changed||restored) ? [...bindings,intermediate] : bindings;

function recordedRows(){
    if (changed) return record('goal-change').lookup;
    if (!restored) return record('resolved');
    const after=record('after-restore');
    return [...after.originals,after.intermediate];
}

const result=live ? await resolveLive({
    bindings, requested, changed, credentials:json('.dev/property-pilot/login.json'),
}) : recordedRows();
assert.equal(result.length,requested.length);
for(const [i,r] of result.entries()){
    const {rule_revision,goal_revision,...definition}=r.property;
    const wanted=structuredClone(starters[i%2].property);
    if(i===2) wanted.goals[1].minimum=5;
    assert.deepEqual(definition,wanted,'Saved definition differs from the reviewed starter or expected edit.');
    assert.deepEqual(propertyBinding(r.case_id,r.property),requested[i],'Resolved binding mismatch.');
    console.log(i===2?'Credit at 5':starters[i].name,'historical_rule',r.historical_rule,'historical_goals',r.historical_goals);
    assert.equal(r.historical_rule,false,'Unexpected rule change. Pause and review.');
    assert.equal(r.historical_goals,(changed&&i===0)||(restored&&i===2),'Unexpected goal history. Inspect the saved minimum and restore only the intended version.');
}
if(changed)console.log('Credit minimum 5 is current. The original minimum 1 is historical.');
if(restored)console.log('Both starters are current. Credit minimum 5 resolves as historical.');
const evidence=json(file('lab/evidence.json'));
const identities=propertyIdentities(file('lab/manifest.json'));
assert.deepEqual(identities,record('identities'),'Manifest identities differ from the reviewed kit. Investigate before proceeding.');
console.log('Check, setup and generator identities match the kit.');
const cases=[
    ['counter','credit',subjects.adjacentOnly,subjects.distinct],
    ['integer','integer',subjects.lossy,subjects.roundTrip],
];
for(const [i,[key,rule,a,b]] of cases.entries()){
    const original=evidence.rows[key+'-original'];
    assert.equal(original.rule,rule);
    for(const [build,subject,expected] of [['A',a,'reproduced'],['B',b,'passed on build']]){
        const row=adapter.replay(original,subject,build,{changedGenerator:build==='B'});
        assert.equal(row.comparison,expected);
        assert.equal(row.runs,1);
        assert.equal(row.goals,null);
        assert.deepEqual(row.example,evidence.rows[key+'-replay-'+build].example);
        console.log(rule,'replay',build,row.comparison,JSON.stringify(row.example));
    }
    const fresh=adapter.explore({rule,subject:b,build:'B',seed:211,budget:1000});
    assert.equal(fresh.status,'PASS');
    assert.equal(fresh.runs,1000);
    assert.deepEqual(fresh.goals,evidence.rows[key+'-fresh-B'].goals);
    assert.deepEqual(Object.keys(fresh.goals),bindings[i].goal_keys);
    for(const g of result[i].property.goals)assert(fresh.goals[g.key]>=g.minimum);
    console.log(rule,'fresh B',fresh.runs,fresh.status,fresh.goals);
}
console.log('Original bindings match the starters. Synthetic checks matched expected outcomes.');
console.log('Fresh goal counts checked against original minima of 1 only. No run was evaluated against 5.');
console.log('QA and engineering must review whether the code implements the intended rules.');

// Offline CLI regressions. No live connection or login is needed.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
function run(...args){
    const result=spawnSync(process.execPath,[join(root,'verify.mjs'),...args],{encoding:'utf8',timeout:20000});
    assert.ifError(result.error);
    return result;
}
test('missing, blank, unrecognized and extra arguments stop before a lookup',()=>{
    for(const args of [[],['--live'],['--live',''],['--live','  '],['--live','--changed'],['--offline','copy.json'],['--live','x','y'],['--offline','--bogus']]){
        const r=run(...args);
        assert.equal(r.status,1);
        assert.match(r.stderr,/--live <original-bindings.json>/);
    }
});
test('a missing file, stale revision, wrong order, goal keys or duplicate UUID cannot pass',t=>{
    const tmp=mkdtempSync(join(tmpdir(),'ttgo-binding-'));
    t.after(()=>rmSync(tmp,{recursive:true,force:true}));
    const path=join(tmp,'copy.json');
    const [a,b]=JSON.parse(readFileSync(join(root,'record/bindings.json')));
    assert.match(run('--live',path).stderr,/ENOENT/);
    for (const values of [[{...a,goal_revision:'0'.repeat(64)},b],[b,a],[{...a,goal_keys:[]},b],[a,{...b,case_id:a.case_id}]]){
        writeFileSync(path,JSON.stringify(values));
        const r=run('--live',path);
        assert.equal(r.status,1);
        assert.match(r.stdout,/Bindings source .*copy.json/);
        assert.match(r.stderr,/original unedited starters|two distinct cases/);
    }
});
for (const flag of ['','--changed','--restored']) test('saved response '+(flag||'baseline'),()=>{
    const r=run('--offline',...[flag].filter(Boolean));
    assert.equal(r.status,0,r.stderr);
    assert.match(r.stdout,/OFFLINE/);
    assert.match(r.stdout,/No run was evaluated against 5/);
    assert.match(r.stdout,/integer fresh B 1000 PASS/);
    if(flag==='--changed')assert.match(r.stdout,/minimum 5 is current/);
    if(flag==='--restored')assert.match(r.stdout,/minimum 5 resolves as historical/);
});

import {resolveLive} from './live.mjs';
import {existsSync,mkdirSync,readdirSync} from 'node:fs';

function mockLookup({resolver,logout}) {
    const warnings=[];
    const fetch=async url=>{
        if (url.endsWith('auth/login')) return new Response('',{headers:{'Set-Cookie':'pilot=dummy'}});
        if (url.endsWith('auth/logout')) return new Response('',{status:logout});
        if (url.endsWith('tests/resolve-properties')) return resolver;
        throw Error('Unexpected URL in mock');
    };
    return {warnings, lookup:resolveLive({bindings:[],requested:[],credentials:{},fetch,warn:(...e)=>warnings.push(e.join(' '))})};
}
test('HTML from a proxy preserves the resolver HTTP status',async()=>{
    const {lookup,warnings}=mockLookup({resolver:new Response('<html>Unavailable</html>',{status:502}),logout:200});
    await assert.rejects(lookup,/resolve-properties returned HTTP 502/);
    assert.deepEqual(warnings,[]);
});
test('a second error at logout cannot replace the original lookup error',async()=>{
    const {lookup,warnings}=mockLookup({resolver:Response.json({error:'unknown pair'},{status:400}),logout:503});
    await assert.rejects(lookup,/HTTP 400 unknown pair/);
    assert.equal(warnings.length,1);
    assert.match(warnings[0],/logout.*HTTP 503/);
});
test('a logout error after a successful lookup still fails the check',async()=>{
    const {lookup}=mockLookup({resolver:Response.json([]),logout:503});
    await assert.rejects(lookup,/logout returned HTTP 503/);
});
test('session preparation archives only the handoff and keeps all previous copies',t=>{
    const cwd=mkdtempSync(join(tmpdir(),'ttgo-session-'));
    t.after(()=>rmSync(cwd,{recursive:true,force:true}));
    mkdirSync(join(cwd,'frontend/src/components'),{recursive:true});
    writeFileSync(join(cwd,'frontend/src/components/PropertyEditor.jsx'),'');
    const state=join(cwd,'.dev/property-pilot');
    mkdirSync(state,{recursive:true});
    const run=command=>spawnSync(process.execPath,[join(root,'start.mjs'),command],{cwd,encoding:'utf8',timeout:3000});
    assert.match(run('stop').stdout,/not running/);
    writeFileSync(join(state,'baseline.json'),'baseline');
    const handoff=join(state,'pilot-bindings.json');
    for (const value of ['first','second']) {
        writeFileSync(handoff,value);
        const r=run('prepare');
        assert.equal(r.status,0,r.stderr);
        assert.match(r.stdout,/archived/);
        assert(!existsSync(handoff));
    }
    assert.match(run('prepare').stdout,/path is clear/);
    assert.equal(readFileSync(join(state,'baseline.json'),'utf8'),'baseline');
    const copies=readdirSync(state).filter(name=>name.startsWith('previous-'));
    assert.deepEqual(copies.map(name=>readFileSync(join(state,name,'pilot-bindings.json'),'utf8')).sort(),['first','second']);
});

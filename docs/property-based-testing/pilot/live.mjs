// Read-only requests to this machine's pilot. Inject fetch for isolated error tests.
import assert from 'node:assert/strict';

async function checkResponse(response, path) {
    if (response.ok) return response;
    let detail;
    if (path==='tests/resolve-properties') {
        try {
            const body=await response.json();
            if (typeof body?.error==='string') detail=body.error;
        } catch {
            // Preserve the HTTP status when the proxy returns HTML or an empty body.
        }
    }
    throw Error(path+' returned HTTP '+response.status+' '+(detail||'Check the local pilot and its login.'));
}

export async function resolveLive({bindings, requested, changed, credentials, fetch=globalThis.fetch, warn=console.warn}) {
    const post=async(path,body,cookie)=>{
        const r=await fetch('http://127.0.0.1:15387/api/'+path,{
            method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
            headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body),
        });
        return checkResponse(r,path);
    };
    const login=await post('auth/login',credentials);
    const cookie=login.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
    assert(cookie,'Local pilot login failed.');
    let failed=false;
    try {
        const rows=await (await post('tests/resolve-properties',requested,cookie)).json();
        for (const b of bindings) {
            const response=await fetch('http://127.0.0.1:15387/api/tests/'+b.case_id,{
                headers:{Cookie:cookie},redirect:'error',signal:AbortSignal.timeout(10000),
            });
            await checkResponse(response,'tests/'+b.case_id);
            const current=await response.json();
            assert(!current.property_read_only,'Enable property authoring for this live pilot.');
            const index=(changed && b===bindings[0]) ? 2 : bindings.indexOf(b);
            assert.deepEqual(current.property,rows[index].property,'Live definition differs from the expected version. Inspect History before proceeding.');
        }
        return rows;
    } catch (error) {
        failed=true;
        throw error;
    } finally {
        try {
            await post('auth/logout',{},cookie);
        } catch (error) {
            if (!failed) throw error;
            warn('Additional logout failure',error.message);
        }
    }
}

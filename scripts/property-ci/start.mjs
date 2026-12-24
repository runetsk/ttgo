// Run from the root of a local, Phase 1-capable TTGO checkout.
import { existsSync, mkdirSync, mkdtempSync, renameSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root = process.cwd();
const command = process.argv[2] ?? 'start';
const evidence = ['evidence', 'stop-evidence'].includes(command);
const state = resolve(evidence ? '.dev/property-review' : '.dev/property-pilot');
const stop = join(state,'stop');
const marker = join(state,'running');
const login = join(state,'login.json');
const host = '127.0.0.1';
const address = host + (evidence ? ':18967' : ':18937');
const api = 'http://' + address;
const port = evidence ? '15417' : '15387';
const ui = 'http://' + host + ':' + port;
if (!existsSync('frontend/src/components/PropertyEditor.jsx')) throw Error('Run from the TTGO root with the Phase 1 editor present.');
process.umask(0o077);
if (process.argv.length > 3 || !['start','stop','prepare','evidence','stop-evidence'].includes(command)) {
    throw Error('Expected start, stop, prepare, evidence or stop-evidence.');
}
function runningPid() {
    try {
        const pid = Number(readFileSync(marker, 'utf8'));
        if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('Invalid pilot marker.');
        process.kill(pid, 0);
        return pid;
    } catch (e) {
        if (e.code === 'ESRCH' || e.code === 'ENOENT') return null;
        throw e;
    }
}
if (command === 'stop' || command === 'stop-evidence') {
    const pid = runningPid();
    if (!pid) {
        console.log('Pilot is not running.');
        process.exit(0);
    }
    writeFileSync(stop, 'stop');
    console.log('Pilot stop requested. Waiting for both servers to exit.');
    const deadline = Date.now() + 30000;
    while (runningPid() === pid) {
        if (Date.now() >= deadline) throw Error('Pilot still running after 30 seconds. Check the launcher before restarting.');
        await sleep(100);
    }
    console.log('Pilot stopped.');
    process.exit(0);
}
if (command === 'prepare') {
    // Called once before a session. Never touch the original baseline.
    const handoff = join(state,'pilot-bindings.json');
    if (existsSync(handoff)) {
        const archive = join(mkdtempSync(join(state,'previous-')), 'pilot-bindings.json');
        renameSync(handoff, archive);
        console.log('Previous handoff archived at', archive);
    }
    if (existsSync(handoff)) throw Error('Old handoff is still present.');
    console.log('Handoff path is clear. Save a new file in step 03.');
    process.exit(0);
}
mkdirSync(state, { recursive: true, mode: 0o700 });
if (runningPid()) throw Error('Pilot already running. Use the stop command before restarting.');
if (existsSync(stop)) unlinkSync(stop);
writeFileSync(marker, String(process.pid));
const children = [];
const exits = [];
let closing = false;
function close() {
    closing = true;
    for (const p of children) if (p.exitCode == null && !p.killed) p.kill('SIGTERM');
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
function start(bin, args, cwd, env) {
    const p = spawn(bin, args, {cwd, env, stdio:'inherit'});
    children.push(p);
    exits.push(new Promise(done => p.once('close', done)));
    p.once('error', err => { console.error(err.message); process.exitCode = 1; close(); });
    p.once('exit', () => { if (!closing) { process.exitCode = 1; close(); } });
}
try {
    if (!existsSync(login)) {
        if (existsSync(join(state,'pilot.db'))) throw Error('Missing pilot login for saved database.');
        writeFileSync(login, JSON.stringify({email:'pilot@example.com', password:randomBytes(18).toString('base64url')},null,2)+'\n',{flag:'wx',mode:0o600});
    }
    const credentials = JSON.parse(readFileSync(login));
    const binary = join(state,'pilot-server');
    execFileSync('go',['build','-tags','sqlite_fts5','-o',binary,'./cmd/server'],{cwd:resolve('backend'),stdio:'inherit'});
    const vite = resolve('frontend/node_modules/vite/bin/vite.js');
    const out = join(state,'site');
    execFileSync(process.execPath,[vite,'build','--outDir',out],{cwd:resolve('frontend'),stdio:'inherit'});
    start(binary, [], state, {PATH:process.env.PATH, HOME:process.env.HOME, TTGO_PROPERTY_AUTHORING:'true',
        TTGO_PROPERTY_REPORTS:evidence?'true':'false', LISTEN_ADDR:address, CORS_ORIGIN:ui, DB_PATH:join(state,'pilot.db'),
        ADMIN_EMAIL:credentials.email, ADMIN_PASSWORD:credentials.password});
    start(process.execPath, [vite,'preview','--outDir',out,'--host',host,'--port',port,'--strictPort'],
        join(root,'frontend'), {...process.env,TTGO_DEV_API_TARGET:api});
    console.log('Local pilot at '+ui+'   Private sign-in file '+login);
    while (!closing && !existsSync(stop)) await sleep(500);
} finally {
    close();
    await Promise.all(exits);
    if (existsSync(stop)) unlinkSync(stop);
    unlinkSync(marker);
}

import { readFileSync } from 'node:fs';
import { propertyEndpoint } from './property-check.js';

export class DeliveryError extends Error {}

export function guidance(err) {
    return err instanceof DeliveryError ? err.message : 'Check configuration and private report storage.';
}

async function rejection(response) {
    const { status } = response;
    const prefix = 'TTGO returned HTTP ' + status + '. ';
    const temporary = 'Retry the same file or lookup after recovery.';
    if (status === 400) {
        const body = await response.json().catch(() => null);
        if (body?.code === 'clock_skew') return prefix + 'Synchronize clocks. Retry the same file when its time is valid.';
        if (body?.code === 'replay_clock') return prefix + 'Replay predates the original. Synchronize clocks and execute the replay again.';
        const index = /^result ([0-9]{1,3}):/.exec(body?.error)?.[1];
        return prefix + (index ? 'Result ' + index + '. ' : '') + 'Invalid report. Check schema, saved revisions and counters before resubmitting.';
    }
    const messages = {
        401: 'Check the API token.',
        403: 'Check the reports flag and write token source assignment.',
        404: 'Check the server, case and original result ID.',
        409: 'Report ID conflict. Compare the original receipt and file.',
        410: 'Evidence withdrawn. Do not republish.',
        413: 'Report exceeds 1 MiB. Reduce the batch size.',
    };
    return prefix + (status >= 500 || status === 429 ? temporary : messages[status] || 'Check the request.');
}

// Consume only a configured TTGO origin. A report never supplies a URL.
export async function propertyRequest(path, body, env = process.env, send = globalThis.fetch) {
    let url;
    try { url = propertyEndpoint(env.TTGO_SERVER_URL, path); }
    catch { throw new DeliveryError('Set TTGO_SERVER_URL to an HTTPS server root or local HTTP server.'); }
    if (!env.TTGO_API_TOKEN?.trim()) throw new DeliveryError('Missing TTGO_API_TOKEN');
    let response;
    try {
        response = await send(url, {
            redirect: 'error', signal: AbortSignal.timeout(15000),
            method: body ? 'POST' : 'GET',
            headers: { Authorization: 'Bearer ' + env.TTGO_API_TOKEN, 'Content-Type': 'application/json' },
            body: body && JSON.stringify(body),
        });
    } catch {
        throw new DeliveryError('TTGO report transport failed or timed out. Retry the same file or lookup after recovery.');
    }
    if (!response.ok) throw new DeliveryError(await rejection(response));
    return response.json().catch(() => { throw new DeliveryError('Invalid TTGO response. Check the receipt.'); });
}

export const publishReport = report => propertyRequest('runs/property-reports', report);

if (import.meta.main) {
    try {
        const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
        const receipt = await publishReport(report);
        console.log('TTGO receipt', receipt.run_id, receipt.status);
    } catch (error) {
        console.error(guidance(error));
        process.exitCode = 2;
    }
}

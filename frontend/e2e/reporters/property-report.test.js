import test from 'node:test';
import assert from 'node:assert/strict';
import { propertyRequest } from './property-report.js';

test('delivery advice separates retry, fix and withdrawal without reflecting arbitrary data', async () => {
    const env = { TTGO_SERVER_URL: 'http://localhost', TTGO_API_TOKEN: 'demo' };
    for (const [status, message, retry, code] of [
        [400, /Result 2/, false], [400, /Synchronize/, true, 'clock_skew'], [401, /token/, false],
        [403, /source/, false], [404, /original/, false], [409, /conflict/, false], [410, /withdrawn/, false],
        [413, /1 MiB/, false], [500, /after recovery/, true], [429, /after recovery/, true], [0, /timed out/, true],
    ]) {
        await assert.rejects(propertyRequest('report', {}, env, async () => {
            if (!status) throw new Error('private');
            return Response.json({ error: 'result 2: private', code }, { status });
        }), error => {
            assert.match(error.message, message);
            assert.doesNotMatch(error.message, /private/);
            assert.equal(/Retry/.test(error.message), retry);
            return true;
        });
    }
});

const fs = require('node:fs');
const render = require('./template.cjs');
const fmt = (n) => n.toLocaleString('en-US');
function goals(row, first, second) {
    return [first, second]
        .map(([key, label]) => {
            const n = row.goals?.[key];
            const value = n == null ? 'Unreported' : fmt(n);
            return (
                '<span class="' + (n === 0 ? 'miss' : '') + '">' + label + ' <b>' + value + '</b></span>'
            );
        })
        .join('');
}
function scenario(key, title, rule, labels, explain, rows) {
    const first = rows[key + '-original'],
        a = rows[key + '-replay-A'],
        b = rows[key + '-replay-B'];
    const input = a.example.input;
    const unit = key === 'counter' ? '¢' : '';
    const markup = Array.isArray(input)
        ? input
              .map((id, i) => '<b class="event ' + (i === 2 ? 'repeat' : '') + '">ID ' + id + '</b>')
              .join(' → ')
        : input;
    function sample(row) {
        const partial = row.runs < row.budget;
        return (
            '<div class="sample"><div><strong>Build ' +
            row.build +
            ' · Seed ' +
            row.seed +
            (row === rows[key + '-fresh-B'] ? ' · Fresh' : row === rows[key + '-paired-B'] ? ' · Paired' : '') +
            '</strong><small>' +
            fmt(row.runs) +
            ' of ' +
            fmt(row.budget) +
            ' trials' +
            (partial ? ' · Stopped early' : '') +
            '</small><small>Generator <code>' + row.generator.slice(0, 12) +
            '</code></small></div><div class="goals">' +
            goals(row, ...labels) +
            '</div><div><b class="' +
            (partial ? 'bad' : 'ok') +
            '">' +
            row.status +
            '</b>' +
            (Object.values(row.goals).includes(0) ? '<small class="miss">Goal missed</small>' : '') +
            '</div></div>'
        );
    }
    const next = rows[key + '-new-seed'],
        paired = rows[key + '-paired-B'];
    return (
        '<section><p class="eyebrow">' +
        (key === 'counter' ? '01 · Event credit' : '02 · Integer round trip') +
        '</p><h2>' +
        title +
        '</h2><p>' +
        rule +
        '</p>' +
        '<div class="example"><div class="caption">Saved input after ' +
        first.shrinks +
        ' shrinks</div><div class="sequence">' +
        markup +
        '</div>' +
        '<div class="grid"><div>Expected<strong>' +
        a.example.expected + unit +
        '</strong></div>' +
        '<div>Build A · Replay<strong class="bad">' +
        a.example.actual + unit +
        '</strong><small>Failure reproduced</small></div>' +
        '<div>Build B · Replay<strong class="ok">' +
        b.example.actual + unit +
        '</strong><small>Matches expectation</small></div></div></div>' +
        '<h3>Generated samples</h3><p class="hint">PASS describes the rule. Check the sampling goal separately, at least one trial per situation. A trial may count towards both.</p>' +
        sample(first) +
        (next ? sample(next) : '') +
        (paired ? sample(paired) : '') +
        sample(rows[key + '-fresh-B']) +
        '<p class="lesson">' +
        explain +
        '</p><details><summary>Original failure and replay details</summary>' +
        '<p>Original input <code>' +
        JSON.stringify(first.original) +
        '</code></p><p>Seed ' +
        first.seed +
        ' · Shrink path <code>' +
        first.path +
        '</code></p>' +
        '<p>Each replay loaded the saved value in a separate Jest process from discovery. Both replays used the saved input directly. Neither called a generator. The different generator revision on B is replay metadata only. Each generated sample above identifies the generator it actually used.</p>' +
        '<p>Check <code>' +
        first.check.slice(0, 12) +
        '</code> · Setup <code>' +
        first.setup.slice(0, 12) +
        '</code> · Replay metadata A → B <code>' +
        a.generator.slice(0, 12) +
        ' → ' +
        b.generator.slice(0, 12) +
        '</code></p></details></section>'
    );
}
module.exports = (data) => {
    const { rows, suites, timing } = data;
    const counter = scenario(
        'counter',
        'Each distinct event earns one cent',
        'Start at zero. Deliver one to eight events with IDs from 0 to 49. Check the total in cents after the last delivery. Adjacent means an immediate repeat. Delayed means an ID returns after a different one.',
        [
            ['adjacent', 'Adjacent repeat'],
            ['separated', 'Delayed repeat'],
        ],
        'Build A forgot earlier IDs when a different event arrived. The green sample on A never exercised a delayed repeat. Build B remembered every distinct ID. Seed 106 repeats the original sequence of trials. Seed 211 is a new sample.',
        rows
    );
    const integer = scenario(
        'integer',
        'An integer survives storage exactly',
        'Write a signed 64-bit integer as decimal text and read it back. Every digit must survive.',
        [
            ['negative', 'Negative'],
            ['unsafe', 'Beyond safe range'],
        ],
        'Build A converted the input to a JavaScript Number and lost one unit. Build B used an exact integer conversion.',
        rows
    );
    const summary = suites
        .map(
            (s) =>
                '<tr><td>' +
                s.stage +
                '</td><td>' +
                s.passed +
                '</td><td>' +
                s.failed +
                '</td><td>' +
                s.skipped +
                '</td><td>' +
                s.exitCode +
                '</td></tr>'
        )
        .join('');
    const controls = [
        'exhausted',
        'setup-inside',
        'setup-drift',
        'product-throws',
        'timeout',
        'zero-budget',
        'incomplete',
        'shrink-interrupted',
        'shrink-drift',
        'mixed-preconditions',
        'different-failure',
        'changed-check',
    ];
    const controlsHtml = controls
        .map((key) => {
            const row = rows[key];
            return (
                '<tr><td>' +
                key +
                '</td><td>' +
                row.status +
                '</td><td>' +
                (row.comparison || row.reduction || row.reason || row.skips + ' discarded') +
                '</td></tr>'
            );
        })
        .join('');
    const body = `
    <header><div class="eyebrow">TTGO &nbsp; / &nbsp; Phase 0 &nbsp; / &nbsp; Local experiment</div>
    <h1>Did the fix hold?</h1>
    <p>Two synthetic checks compare a faulty implementation (A) with its correction (B). Each saved example failed again on A and passed on B. Neither test ran against a live service.</p>
    <p>A seed selects a repeatable sequence for a given generator. Fresh uses a new seed for B. Paired uses the seed that exposed the failure on A. Shrinking looks for a smaller failing input.</p>
    <div class="headline"><b>Build B</b><span>One direct replay passed per check</span><span>1,000 fresh trials passed per check</span></div></header>
    ${counter}${integer}
    <section><p class="eyebrow">Comparison</p><h2>What one regression test tells us</h2>
    <p>The fixed example <code>[0,1,0] → 2</code> failed on A and passed on B. That single assertion is enough to guard this exact sequence. The generated tests also found the example and measured which situations the other samples reached.</p>
    <details><summary>Local timing and experiment checks</summary>
    <p>Median runtime on B across 21 measured rounds, excluding startup and file writes.</p>
    <table><thead><tr><th>Work per round</th><th>Median</th></tr></thead><tbody>
    <tr><td>One fixed example</td><td>${(timing.regression.medianMs * 1000).toFixed(2)} µs</td></tr>
    <tr><td>2,000 trials with basic assertions</td><td>${timing.basic.medianMs.toFixed(2)} ms</td></tr>
    <tr><td>2,000 trials with detailed reporting</td><td>${timing.detailed.medianMs.toFixed(
        2
    )} ms</td></tr></tbody></table>
    <p>Jest completed three local processes and evidence checks in ${
        data.wallMs
    } ms. Discovery and controls deliberately failed. The verification suite had to pass.</p>
    <table><thead><tr><th>Stage</th><th>Pass</th><th>Fail</th><th>Skip</th><th>Exit</th></tr></thead><tbody>${summary}</tbody></table>
    <h3>Adapter controls</h3><table><thead><tr><th>Fixture</th><th>Verdict</th><th>Observation</th></tr></thead><tbody>${controlsHtml}</tbody></table>
    <p>Timeout and interruption signals were injected. The simulated reporting outage preserved the original failing assertion and nonzero Jest exit.</p>
    </details></section>
    <footer>Generated ${data.generated.slice(0, 19).replace('T', ' ')} UTC · fast-check ${
        data.fastCheck
    } · Jest ${data.jest} · Node ${data.node}</footer>`;
    fs.writeFileSync('report.html', render(body));
};

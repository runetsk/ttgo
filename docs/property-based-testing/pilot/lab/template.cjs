module.exports = (body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>TTGO · Property evidence · Phase 0</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#eef2f5;color:#152c38;font:16px/1.52 system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:876px;margin:auto;padding:28px 22px}
section,header{padding:32px 38px;border-radius:16px;background:white;box-shadow:0 2px 6px #122d3910;margin-bottom:18px}
header{background:#123244;color:#f8fcfe}
.eyebrow,.caption{font-weight:700;letter-spacing:.1em;font-size:12px;text-transform:uppercase;margin:0;color:#176365}
header .eyebrow{color:#8edfd4}
h1,h2,h3,p{margin:0}h1,h2{letter-spacing:-.035em;line-height:1.2;margin:8px 0 10px}
h1{font-size:clamp(32px,6vw,46px)}h2{font-size:clamp(23px,4vw,30px)}h3{font-size:17px}
header p{color:#deebee;max-width:680px}.headline{display:flex;gap:6px 24px;flex-wrap:wrap;border-top:1px solid #496777;padding-top:16px;margin-top:22px;font-size:14px;color:#a9eedb}
.example{background:#f3f6f8;padding:18px 22px;border-radius:10px;margin:20px 0 24px}
.caption,.hint,small,footer{color:#526777}.hint,footer,small{font-size:13px}small{display:block}
.sequence{font-size:20px;margin:10px 0 16px;font-weight:650;overflow-wrap:anywhere}
.event{display:inline-block;border:1px solid #cbd9dd;border-radius:7px;padding:5px 13px;font-size:16px;background:white}.repeat{background:#e5e4fc;color:#493894;border-color:#aaa1ea}
.grid,.sample{display:grid;align-items:start;gap:14px;font-size:14px}.grid{grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid #cedade;padding-top:12px}
.grid strong{display:block;font-size:17px;overflow-wrap:anywhere}.ok{color:#0a7051}.bad{color:#af3042}.miss{color:#905408;font-weight:650}
.sample{grid-template-columns:1fr 1.2fr .63fr;border-bottom:1px solid #e2e8ec;padding:13px 0;align-items:center}.sample>div:last-child{text-align:right}.goals span{display:flex;justify-content:space-between;gap:10px}
.lesson{margin:16px 0 0;border-left:3px solid #229387;padding-left:14px;font-size:15px}
details{margin-top:16px;font-size:14px}summary{cursor:pointer;color:#175974;font-weight:650;padding:6px 0}details p,details h3{margin:12px 0}code,td{overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{text-align:left;padding:7px 6px;border-bottom:1px solid #d7e3e6}th{background:#f2f5f7}footer{text-align:center}
@media(max-width:740px){.grid{grid-template-columns:1fr;gap:8px}.grid>div{display:flex;justify-content:space-between;gap:3px 8px;align-items:baseline;flex-wrap:wrap}.grid small{width:100%}.grid strong{font-size:15px}}
@media(max-width:540px){main{padding:10px}section,header{padding:20px 16px}.headline{display:grid}.example{padding:13px}.sample{grid-template-columns:1fr auto;gap:6px}.goals{grid-row:2;grid-column:1/-1}.event{padding:4px 9px}td,th{padding:5px 3px;font-size:12px}.sequence{font-size:17px}}
@media print{body{background:white;font-size:12px}main{padding:0}header,section{color:#152c38;box-shadow:none;padding:8px;break-inside:avoid}header .eyebrow,header p,.headline{color:#152c38}details:not([open]){display:none}}
</style></head><body><main>${body}</main></body></html>`;

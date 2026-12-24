"""Run the actual history UI with a synthetic in-memory RPC, never a database."""
from pathlib import Path
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
os.chdir(Path(__file__).resolve().parent)
web = Path(os.environ['QA_WEBKIT']).resolve()
source = Path('../../index.html')
html = source.read_text()
print('UI source SHA256',hashlib.sha256(html.encode()).hexdigest(),flush=True)
for key in ['URL','KEY']:
    html, n = re.subn('^const SB_'+key+'_INLINE = .*?;.*$', 'const SB_'+key+'_INLINE = "";', html, flags=re.M)
    assert n == 1
assert not re.search(r'[\w-]{14,}\.supabase\.|eyJh[\w-]{24,}|sb_publishable_[\w-]{8,}|sb_secret_[\w-]{8,}', html), "Endpoint or credential residue"
start=html.index('const DB = {')
end=html.index('\n};',start)
tables=re.findall(r'(?:^  |, +)([a-z_]\w*): *(?:\[|BEAN_MASTER)',html[start:end],re.M)
assert len(tables)>10
html=html[:start]+'const DB = '+json.dumps({t:[] for t in tables})+html[end+2:html.rindex('\ninitDB().then(')]
html=html.replace('function readConf(){','function readConf(){return {url:"",key:""};')
html=re.sub('<script[^>]*src=[^>]+>.*?</script>', '', html,flags=re.S)
head="""<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<script>
window.onerror=(m,s,l,c,e)=>{document.title="CRASH "+l+" "+m;};
window.externalCalls=0;
const localStorage={getItem(){return null},setItem(){},removeItem(){}},sessionStorage=localStorage;
const Clock=Date;window.Date=class extends Clock{constructor(...args){super(...(args.length?args:[Clock.parse('2026-10-02T13:00:00+09:00')]))}static now(){return Clock.parse('2026-10-02T13:00:00+09:00')}};
const rejectNetwork=()=>{window.externalCalls++;throw Error('offline')};
window.fetch=window.WebSocket=window.XMLHttpRequest=window.EventSource=rejectNetwork;
navigator.sendBeacon=rejectNetwork;
</script>"""
html = html.replace('<head>', '<head>'+head, 1)
assert html.index('connect-src')<html.index('<script')
html += 'window.QA_MODE='+json.dumps(sys.argv[1] if len(sys.argv)>1 else 'all')+';\n'+Path('history.js').read_text()+'</script></body></html>'
assert not re.search(r'[\w-]{14,}\.supabase\.|eyJh[\w-]{24,}|sb_publishable_[\w-]{8,}|sb_secret_[\w-]{8,}',html)
failed=False
with tempfile.TemporaryDirectory(dir='.') as tmp:
    f=Path(tmp).resolve()/'locked.html'
    f.write_text(html)
    for w,h in [(1110,891),(390,844)]:
        stamp='history-'+(sys.argv[1] if len(sys.argv)>1 else 'all')+'-'+str(w)
        assert re.fullmatch(r'[a-z0-9-]+',stamp)
        x=subprocess.run([web,f,(Path(stamp+'.png')).resolve(),str(w),str(h)],capture_output=True,text=True,timeout=18)
        print(x.stdout[:950],flush=True)
        if x.returncode or 'PASS' not in x.stdout or 'network=0' not in x.stdout:
            failed=True
            if x.returncode:print('WebKit exit',x.returncode)
sys.exit(failed)

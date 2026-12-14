# The M5-T06 auditor's independent recount: standard library only, reads only.
#   python3 -I docs/evidence/m5-t06/recount.py var/benchmark/<run>
import json, math, hashlib, collections, bisect, sys
D=sys.argv[1].rstrip('/')+'/'  # the run directory
raw=open(D+'manifest.json','rb').read(); M=json.loads(raw)
S=json.load(open(D+'schedule.json'))
R=json.load(open(D+'run.json'))
REP=json.load(open(D+'report.json'))
header=initial=final=None; reqs=[]; kinds=collections.Counter()
for line in open(D+'trace.jsonl','rb'):
    o=json.loads(line); kinds[o['kind']]+=1
    if o['kind']=='header': header=o
    elif o['kind']=='initial': initial=o
    elif o['kind']=='final': final=o
    else: reqs.append(o)
print('kinds',dict(kinds))
print('manifest sha matches header', hashlib.sha256(raw).hexdigest()==header['manifestSha256'])
W0=int(final['window']['start']); W1=int(final['window']['end'])
print('window length s',(W1-W0)/1e9,'gap after warmupStart+10s (s)',(W0-int(REP['run']['warmupStart'])-10**10)/1e9)
ws=int(R['run']['warmupStart']) if 'run' in R else int(REP['run']['warmupStart'])
pass
# schedule
sq=[s['seq'] for s in S]; tq=[r['seq'] for r in reqs]
print('schedule n',len(S),'unique',len(set(sq)),'contiguous',sorted(sq)==list(range(len(S))))
print('trace n',len(reqs),'dups',len(tq)-len(set(tq)),'missing',len(set(sq)-set(tq)),'extra',len(set(tq)-set(sq)))
bys={s['seq']:s for s in S}
mism=0
for r in reqs:
    s=bys[r['seq']]
    body=None if r['requestBody'] is None else json.loads(r['requestBody'])
    if r['method']!=s['method'] and not(s['intent']=={'effect':'remove'}) : mism+=1
    if r['due']!=s['due'] or r['actor']!=s['actor']: mism+=1
    if r['method']=='GET' and r['path']!=s['path']: mism+=1
    if r['method']!='GET' and not r['path'].startswith(s['path']): mism+=1
print('trace/schedule mismatches',mism)
print('phases planned by seq/trace', collections.Counter((r['phase'],r['method']) for r in reqs))
# planned phases from schedule due times
pl=collections.Counter()
for s in S:
    d=int(s['due'])
    pl[('GET' if s['method']=='GET' else 'write', 'warm' if d<W0 else ('win' if d<W1 else 'after'))]+=1
print('schedule by due',dict(pl))
rd=[r for r in reqs if r['method']=='GET']; wr=sorted([r for r in reqs if r['method']!='GET'],key=lambda r:r['seq'])
meas=[r for r in rd if r['phase']=='measured']; warm=[r for r in rd if r['phase']=='warmup']
for r in reqs:
    for k in ('due','start','end'): r[k]=int(r[k]) if r[k] is not None else None
print('phase/due consistent', all(W0<=r['due']<W1 for r in meas), all(ws<=r['due']<W0 for r in warm))
gaps=[b['due']-a['due'] for a,b in zip(sorted(meas,key=lambda r:r['seq']),sorted(meas,key=lambda r:r['seq'])[1:])]
print('measured due gap ns min/max',min(gaps),max(gaps))
print('statuses reads',collections.Counter((r['phase'],r['status']) for r in rd),'writes',collections.Counter((r['method'],r['status']) for r in wr))
print('cacheControl',collections.Counter(r['cacheControl'] for r in reqs))
print('null end', sum(r['end'] is None for r in reqs))
print('start<due', sum(r['start']<r['due'] for r in reqs), 'end<=start', sum(r['end']<=r['start'] for r in reqs))
def pct(x,p):
    x=sorted(x); return x[max(0,math.ceil(p/100*len(x))-1)]
for name,L in (('measured',meas),('warmup',warm),('writes',wr)):
    for lab,key in (('dispatch','start'),('due','due')):
        v=[(r['end']-r[key])/1e6 for r in L]
        print(name,lab,'n',len(v),'p50 %.6f p95 %.6f p99 %.6f max %.6f'%(pct(v,50),pct(v,95),pct(v,99),max(v)))
inwin=sum(1 for r in meas if r['status']==200 and r['end']<=W1)
print('in window',inwin,'rate',inwin/60,'drained',len(meas)-inwin, 'inwin incl lower', sum(1 for r in meas if W0<=r['end']<=W1))
print('deadline: max (end-due) all ms', max((r['end']-r['due'])/1e6 for r in reqs))
# concurrency
ev=sorted([(r['start'],1) for r in rd]+[(r['end'],-1) for r in rd]); c=m=0
for t,d in ev: c+=d; m=max(m,c)
print('max in flight reads',m)
# 1s buckets of dispatch
b=collections.Counter((r['start']-W0)//10**9 for r in meas); print('dispatch per sec min/max',min(b.values()),max(b.values()),len(b))
# worst
worst=sorted(rd,key=lambda r:r['end']-r['start'],reverse=True)[:5]
print('slowest reads',[(r['seq'],r['phase'],round((r['end']-r['start'])/1e6,2),round((r['start']-ws)/1e9,3)) for r in worst])
# writes
print('writes',len(wr),'all sent in window',all(W0<=r['start']<W1 for r in wr),'all done in window',all(r['end']<=W1 for r in wr))
revs=[]
for r in wr:
    r['resp']=json.loads(r['responseBody']); r['rev']=r['resp']['policyRevision']; revs.append(r['rev'])
print('changed flags',collections.Counter(r['resp'].get('changed') for r in wr))
print('revs strictly inc',all(b>a for a,b in zip(revs,revs[1:])),revs[0],revs[-1],len(set(revs)))
print('serial writer', all(b['start']>=a['end'] for a,b in zip(wr,wr[1:])))
off=[(r['due']-W0)/1e9 for r in wr]; print('write due offsets',off[:4],off[-2:])
print('kinds alternate',collections.Counter(('plan' if '/plans/' in r['path'] else 'override') for r in wr))
# history
H=final['history']; print('history ids',[h['id'] for h in H]==revs, len(H), 'apiHistory keys', list(final['apiHistory'].keys()) if isinstance(final['apiHistory'],dict) else len(final['apiHistory']), 'requestCount',final['requestCount'],'window',final['window'])
print('initial historyCount',initial['historyCount'])
# ---- independent resolver from manifest
types={c['key']:c['type'] for c in M['capabilities']}
acct={a[0]:a[2] for a in M['accounts']}
grants={(g[0],g[1]):g[2] for g in M['planGrants']}
ovr={(o[0],o[1]):(o[2], o[3] if len(o)>3 else None) for o in M['overrides']}
# initial trace state vs manifest
bad=0
for e in initial['current']:
    k=(e['subjectId'],e['capabilityKey']); v=None if e['value'] is None else json.loads(e['value'])
    if e['subjectKind']=='plan': bad+= grants.get(k)!=v
    else: bad+= ovr.get(k)!=(e['effect'],v)
print('initial vs manifest mismatches',bad,'entries',len(initial['current']),'manifest',len(grants)+len(ovr))
# apply writes
changes=collections.defaultdict(list)  # key -> [(rev, state)]
def base(kind,k):
    return grants.get(k) if kind=='plan' else ovr.get(k)
def at(kind,k,rev):
    cur=base(kind,k)
    for rv,st in changes.get((kind,k),()):
        if rv<=rev: cur=st
    return cur
hbad=0
for r,h in zip(wr,H):
    p=r['path'].split('/'); body=json.loads(r['requestBody'])
    kind='plan' if p[2]=='plans' else 'ovr'
    k=(p[3],p[5]); 
    remove=r['method'] in ('DELETE',) or p[-1]=='remove'
    before=at(kind,k,r['rev']-1)
    if remove: after=None
    elif kind=='plan': after=body['value']
    else: after=(body['effect'], body.get('value'))
    def snap(st):
        if st is None: return None
        if kind=='plan': return {'value':st}
        return {'effect':st[0],'value':st[1]} if st[0]=='grant' else {'effect':'revoke'}
    hb=None if h['before'] is None else json.loads(h['before']); ha=None if h['after'] is None else json.loads(h['after'])
    if hb!=snap(before) or ha!=snap(after) or h['subjectId']!=k[0] or h['capabilityKey']!=k[1] or h['actor']!=r['actor'] or h['reason']!=body.get('reason'): hbad+=1
    if before==after: hbad+=1
    changes[(kind,k)].append((r['rev'],after)); r['kind']=kind; r['key']=k
print('history vs intended mismatches',hbad, 'edited keys',sorted(changes))
print('write methods', collections.Counter((r['method'],r['path'].split('/')[2]) for r in wr))
wrong=0; ex=[]
for r in rd:
    b=json.loads(r['responseBody']); r['b']=b
    p=r['path'].split('/'); a,cap=p[3],p[5]; rev=b['policyRevision']; plan=acct[a]
    g=at('plan',(plan,cap),rev); o=at('ovr',(a,cap),rev)
    if o is not None:
        src='override'
        allowed,val=(True,o[1]) if o[0]=='grant' else (False,None)
    elif g is not None: src,allowed,val='plan',True,g
    else: src,allowed,val='default',False,None
    exp={'accountId':a,'capability':cap,'type':types[cap],'policyRevision':rev,'allowed':allowed,'value':val,
         'explanation':{'source':src,'plan':{'id':plan,'grant':None if g is None else {'value':g}},
          'override':None if o is None else ({'effect':'grant','value':o[1]} if o[0]=='grant' else {'effect':'revoke'})}}
    if json.dumps(b,sort_keys=True)!=json.dumps(exp,sort_keys=True):
        wrong+=1
        if len(ex)<3: ex.append((b,exp))
    r['src']=src; r['allowed']=allowed; r['a']=a; r['cap']=cap; r['plan']=plan
print('reads checked',len(rd),'decision mismatches',wrong,ex)
# ordering
we=sorted((w['end'],w['rev']) for w in wr); wst=sorted((w['start'],w['rev']) for w in wr)
ek=[x[0] for x in we]; sk=[x[0] for x in wst]
stale=future=0
for r in rd:
    i=bisect.bisect_left(ek,r['start']); lo=we[i-1][1] if i else 0
    j=bisect.bisect_left(sk,r['end']); hi=wst[j-1][1] if j else 0
    stale+= r['b']['policyRevision']<lo; future+= r['b']['policyRevision']>hi
print('stale',stale,'future',future)
# read-read
bs=sorted(rd,key=lambda r:r['start']); be=sorted(rd,key=lambda r:r['end']); i=0; mx=0; v=0
for r in bs:
    while i<len(be) and be[i]['end']<r['start']: mx=max(mx,be[i]['b']['policyRevision']); i+=1
    v+= r['b']['policyRevision']<mx
print('read-read regressions',v)
# coverage
def affected(w,r):
    if w['kind']=='plan': return r['plan']==w['key'][0] and r['cap']==w['key'][1] and r['src']!='override'
    return (r['a'],r['cap'])==w['key']
okm=[r for r in meas if r['status']==200]
minb={'plan':10**9,'ovr':10**9}; mina=dict(minb); ov={'plan':set(),'ovr':set()}; ovE={'plan':0,'ovr':0}; both={'plan':0,'ovr':0}; lowrev=0
for w in wr:
    k=w['kind']
    aff=[r for r in okm if affected(w,r)]
    before=sum(1 for r in aff if max(W0,w['start']-10**9)<=r['end']<=w['start'])
    after=[r for r in aff if w['end']<=r['start']<=min(W1,w['end']+10**9)]
    lowrev+=sum(r['b']['policyRevision']<w['rev'] for r in after)
    o=[r for r in aff if r['start']<=w['end'] and r['end']>=w['start']]
    ov[k].update(r['seq'] for r in o); ovE[k]+=bool(o)
    both[k]+= len({r['b']['policyRevision']>=w['rev'] for r in o})==2
    minb[k]=min(minb[k],before); mina[k]=min(mina[k],len(after))
print('coverage min before',minb,'min after',mina,'after with old rev',lowrev,'overlap distinct reads',{k:len(v) for k,v in ov.items()},'edits with overlap',ovE,'seen both ways',both)
comb=collections.Counter((types[r['cap']],r['src'],r['allowed']) for r in okm)
print('combos',len(comb),'min',min(comb.values()),sorted(comb.items()))
# hot
hot=sum(1 for r in meas if any(affected(w,r) for w in (wr[0],wr[1]))); print('share of measured reads on the two edited keys',hot/len(meas))
print('edited keys', {(w['kind'],w['key']) for w in wr})

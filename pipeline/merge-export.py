"""Merge a new Google Timeline export into the site assets of the previous refresh. Never changes raw
exports or saved state. For a first run, pipeline/init-workdir.py writes an empty "previous" folder.

New output directory only; content IDs, source hashes and removed-record conflicts
are checked before staging. Existing city assignments and evidence are retained.
"""
import argparse, collections, copy, datetime as dt, decimal, hashlib, json, math
from pathlib import Path

def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()

def ms(s):
    d=dt.datetime.fromisoformat(s.replace('Z','+00:00'))
    if d.tzinfo is None: raise ValueError('Timestamp requires offset')
    return round(d.timestamp()*1000)

def point(s):
    if not isinstance(s,str) or not s.startswith('geo:'): return None
    a,b=map(float,s[4:].split(','))
    if not (-90<=a<=90 and -180<=b<=180) or [a,b]==[0,0]: return None
    return [a,b]

def distance(a,b):
    p,q=map(math.radians,[a[0],b[0]])
    h=math.sin((q-p)/2)**2+math.cos(p)*math.cos(q)*math.sin(math.radians(b[1]-a[1])/2)**2
    return 6371008.8*2*math.asin(min(1,math.sqrt(h)))

def readjs(p):
    s=p.read_text(); return json.loads(s[s.index('{'):].strip().rstrip(';'))

def writejs(p,name,value):
    p.write_text('window.'+name+'='+json.dumps(value,ensure_ascii=False,separators=(',',':'),allow_nan=False)+';\n')

def main(args):
    before=json.loads(args.previous.read_bytes()); raw=args.source.read_bytes(); rows=json.loads(raw)
    oldhash={digest(r):r for r in before}; newhash={digest(r):r for r in rows}
    assert len(oldhash)==len(before) and len(newhash)==len(rows), 'Duplicate raw records'
    old=readjs(args.assets/'detail.js'); history=readjs(args.assets/'history.js'); geo=readjs(args.assets/'geography.js')
    previous_mov=json.loads((args.assets/'movements.json').read_text())
    prev_mov_by_id={m['id']:m for m in previous_mov['records']}
    state=json.loads(args.state.read_text())
    removed=set(oldhash)-set(newhash); added=set(newhash)-set(oldhash)
    new_movement_ids={'google-activity-'+h[:20] for h,r in newhash.items() if 'activity' in r}
    reconstructed=[copy.deepcopy(m) for m in previous_mov['records'] if m.get('reconstructed')]
    for m in reconstructed:
        if m.get('replaces') not in new_movement_ids:
            raise ValueError('Reconstruction source changed; reconcile before importing: '+m['id'])
    new_movement_ids.update(m['id'] for m in reconstructed)
    orphan_reviews=set(state['reviews'])-new_movement_ids
    if orphan_reviews: raise ValueError('Saved reviews need explicit reconciliation: '+str(sorted(orphan_reviews)))
    old_visits={v['id']:v for v in old['visits']}; replacements=[]; tail_dropped=[]
    # Google re-segments the last hours of an export (open visit, last flight, last path) in the next one.
    # A removed row counts as tail when it starts on the old export's last day or ends within 24 h of its
    # last timestamp; anything with a saved review or place name still needs manual reconciliation.
    last_end=max((r['endTime'] for r in before),key=ms) if before else None
    for h in removed:
        row=oldhash[h]
        candidates=[(nh,r) for nh,r in newhash.items() if nh in added and 'visit' in r and 'visit' in row and r['startTime']==row['startTime'] and r['visit']['topCandidate']['placeID']==row['visit']['topCandidate']['placeID']]
        if len(candidates)!=1:
            tail_day=max(r['endTime'] for r in before)[:10]
            in_tail=row['startTime'][:10]>=tail_day or ms(row['endTime'])>=ms(last_end)-24*3600*1000
            rid=('google-visit-' if 'visit' in row else 'google-activity-')+h[:20]
            if in_tail and rid not in state['reviews'] and rid not in state.get('placeNames',{}):
                tail_dropped.append({'id':rid,'start':row['startTime'],'kind':[k for k in ('visit','activity','timelinePath') if k in row][0]}); continue
            raise ValueError('Removed source row needs manual reconciliation: '+h)
        nh,nr=candidates[0]; oldid='google-visit-'+h[:20]; newid='google-visit-'+nh[:20]
        if oldid in state.get('placeNames',{}): raise ValueError('Visit-specific name requires reconciliation')
        replacements.append({'old':oldid,'new':newid,'start':row['startTime'],'oldEnd':row['endTime'],'newEnd':nr['endTime']})
        old_visits[newid]={**old_visits[oldid],'id':newid}
    if {digest(r) for r in rows if 'timelineMemory' in r}!={digest(r) for r in before if 'timelineMemory' in r}:
        raise ValueError('Automatic summaries changed; reconcile titles before importing')
    cities={c['id']:c for c in old['cities']}
    allcities=[]
    for line in (args.reference/'cities15000.txt').read_text().splitlines():
        f=line.split('\t')
        if len(f)==19: allcities.append({'id':f[0],'name':f[1],'ascii':f[2],'lat':float(f[4]),'lon':float(f[5]),'country':f[8],'admin1':f[10]})
    admin={f[0]:f[1] for l in (args.reference/'admin1.txt').read_text().splitlines() if len(f:=l.split('\t'))>=4}
    countries={f[0]:f[4] for l in (args.reference/'countries.txt').read_text().splitlines() if not l.startswith('#') and len(f:=l.split('\t'))>4}
    visits=[]; paths=collections.defaultdict(list); years=collections.defaultdict(collections.Counter); months=collections.Counter(); daily=collections.Counter(); counts=collections.Counter(); cells={}; pathcount=0
    def cell(p,day):
        if not p:return
        key=(int(day[:4]),round(p[0],1),round(p[1],1))
        v=cells.setdefault(key,{'year':key[0],'lat':key[1],'lon':key[2],'count':0,'firstDate':day,'lastDate':day})
        v['count']+=1;v['firstDate']=min(day,v['firstDate']);v['lastDate']=max(day,v['lastDate'])
    for row in rows:
        kinds=[k for k in ['visit','activity','timelinePath','timelineMemory'] if k in row]
        assert len(kinds)==1
        kind=kinds[0]; day=row['startTime'][:10]; counts[kind]+=1;years[int(day[:4])][kind]+=1;months[day[:7]]+=1;daily[day]+=1
        h=digest(row); start,end=ms(row['startTime']),ms(row['endTime'])
        if kind=='visit':
            v=row[kind]; c=v['topCandidate']; p=point(c['placeLocation'])
            if not p: raise ValueError('Invalid visit coordinate')
            vid='google-visit-'+h[:20]; prev=old_visits.get(vid)
            cid=prev['cityId'] if prev else ''; km=prev['cityDistanceKm'] if prev else None
            if not prev:
                near=min(allcities,key=lambda z:distance(p,[z['lat'],z['lon']]))
                d=distance(p,[near['lat'],near['lon']])
                if d<=80000:
                    cid=near['id'];km=round(d/1000,1)
                    cities.setdefault(cid,{k:near[k] for k in ['id','name','ascii','lat','lon','country']})
                    geo.setdefault(cid,{'cityName':near['name'],'countryCode':near['country'],'countryName':countries[near['country']],'admin1Code':near['admin1'],'regionName':admin.get(near['country']+'.'+near['admin1'],''),'lat':near['lat'],'lon':near['lon']})
            visits.append({'id':vid,'start':row['startTime'],'end':row['endTime'],'startMs':start,'endMs':end,'lat':round(p[0],6),'lon':round(p[1],6),'durationMinutes':(end-start)/60000,'placeID':c['placeID'],'probability':float(v['probability']),'topCandidateProbability':float(c['probability']),'hierarchyLevel':v['hierarchyLevel'],'cityId':cid,'cityDistanceKm':km,'semanticType':c.get('semanticType')})
            cell(p,day)
        elif kind=='timelinePath':
            pts=[]
            for q in row[kind]:
                p=point(q['point'])
                if not p: raise ValueError('Invalid path coordinate')
                t=start+int((decimal.Decimal(q['durationMinutesOffsetFromStartTime'])*60000).to_integral_value(rounding=decimal.ROUND_HALF_UP))
                pts.append([round(p[0],6),round(p[1],6),t]); cell(p,day)
            pathcount+=len(pts)
            paths[int(day[:4])].append({'id':'google-path-'+h[:20],'start':row['startTime'],'end':row['endTime'],'startMs':start,'endMs':end,'points':pts})
        elif kind=='activity':
            cell(point(row[kind]['start']),day);cell(point(row[kind]['end']),day)
    analysis=json.loads(args.analysis.read_text()); movements=[]
    assert analysis['provenance']['sourceSha256']==hashlib.sha256(raw).hexdigest()
    for m in analysis['activities']:
        value={k:m[k] for k in ['id','stableId','sourceIndex','start','end','startMs','endMs','durationMinutes','mode','candidateProbability','flags','suggestedMode','suggestedModeRationale']}
        for out,inside in [('distanceMeters','sourceDistanceMeters'),('endpointMeters','endpointGreatCircleMeters'),('speedKmh','sourceImpliedSpeedKmh'),('endpointSpeedKmh','endpointImpliedSpeedKmh')]: value[out]=m[inside]
        for out,inside in [('from','startPoint'),('to','endPoint')]:value[out]=dict(zip(['lat','lon'],m[inside])) if m[inside] else None
        prev=prev_mov_by_id.get(m['id'],{})
        if prev.get('evidence'):value['evidence']=prev['evidence']
        for key in ['supersededBy','replacementReason']:
            if key in prev:value[key]=copy.deepcopy(prev[key])
        movements.append(value)
    movements.extend(reconstructed)
    movements.sort(key=lambda m:m['startMs'])
    lo=min(rows,key=lambda r:ms(r['startTime']))['startTime']; hi=max(rows,key=lambda r:ms(r['endTime']))['endTime']
    history.update(sourceFileName=args.source.name,sourceBytes=len(raw),sourceSha256=hashlib.sha256(raw).hexdigest(),recordCount=len(rows),counts=dict(counts),dateRange={'start':lo,'end':hi,'displayStart':lo[:10],'displayEnd':hi[:10]},yearCounts=[{'year':y,'total':sum(c.values()),'counts':dict(c)} for y,c in sorted(years.items())],monthCounts=dict(sorted(months.items())),dailyCounts=[{'date':d,'count':c} for d,c in sorted(daily.items())],distinctStartDateCount=len(daily),pathPointCount=pathcount,spatialCells=[cells[k] for k in sorted(cells)])
    history['spatialCellMethod']['coordinateObservationCount']=sum(c['count'] for c in cells.values())
    args.output.mkdir(parents=True,exist_ok=False);(args.output/'paths').mkdir()
    writejs(args.output/'history.js','TIMELINE_HISTORY',history)
    writejs(args.output/'detail.js','TIMELINE_DETAIL',{'visits':sorted(visits,key=lambda v:v['startMs']),'cities':list(cities.values()),'pathYears':sorted(paths),'method':old['method'],'sourceCounts':{'visits':len(visits),'pathWindows':counts['timelinePath'],'pathPoints':pathcount}})
    writejs(args.output/'geography.js','TIMELINE_GEOGRAPHY',geo)
    for year,values in paths.items():(args.output/'paths'/f'{year}.json').write_text(json.dumps(sorted(values,key=lambda p:p['startMs']),separators=(',',':')))
    dataset={'records':movements,'rules':analysis['rules'],'summary':analysis['totalsFlags'],'provenance':analysis['provenance']}
    if previous_mov.get('reconstruction'):dataset['reconstruction']=copy.deepcopy(previous_mov['reconstruction'])
    (args.output/'movements.json').write_text(json.dumps(dataset,ensure_ascii=False,separators=(',',':'),allow_nan=False))
    if (args.assets/'reconstruction.js').exists():
        (args.output/'reconstruction.js').write_bytes((args.assets/'reconstruction.js').read_bytes())
    result={'sourceSha256':hashlib.sha256(raw).hexdigest(),'oldRecords':len(before),'newRecords':len(rows),'retained':len(set(oldhash)&set(newhash)),'added':len(added),'removed':len(removed),'replacements':replacements,'tailDropped':tail_dropped,'counts':dict(counts),'lastTimestamp':hi,'savedRevision':state['revision'],'preservedReviewIds':sorted(state['reviews']),'newCityCount':len(cities)-len(old['cities']),'pathPoints':pathcount,'output':str(args.output)}
    (args.output/'import-receipt.json').write_text(json.dumps(result,indent=2));print(json.dumps(result))

if __name__=='__main__':
    p=argparse.ArgumentParser()
    for n in ['previous','source','assets','analysis','state','reference','output']:p.add_argument('--'+n,type=Path,required=True)
    main(p.parse_args())

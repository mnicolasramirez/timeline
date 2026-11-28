'use strict';
(function(root){
  const C=typeof module!=='undefined'&&module.exports?require('./explore-core.js'):root.TimelineCore;
  const policy={version:'night-rule-v1',home:[0,0],homeCountry:'',homeStart:'',domesticRadiusKm:25,nightHour:3,longStayHours:36};
  const DAY=86400000;
  const offset=s=>s.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1]||'Z';
  const civil=ms=>new Date(ms).toISOString().slice(0,10);
  function km(a,b){const rad=x=>x*Math.PI/180;const p=rad(a[0]),q=rad(b[0]);const h=Math.sin((q-p)/2)**2+Math.cos(p)*Math.cos(q)*Math.sin(rad(b[1]-a[1])/2)**2;return 6371.0088*2*Math.asin(Math.min(1,Math.sqrt(h)));}
  function dates(start,end){const out=[];for(let t=Date.parse(start+'T00:00:00Z');t<=Date.parse(end+'T00:00:00Z');t+=DAY)out.push(civil(t));return out;}
  function localDate(ms,tz){const base=Date.parse('2000-01-01T00:00:00'+tz)-Date.parse('2000-01-01T00:00:00Z');return civil(ms-base);}
  function nightDates(record,tz=offset(record.start)){
    const first=localDate(record.startMs,tz),last=localDate(record.endMs,tz);
    return dates(first,last).filter(day=>{const t=Date.parse(day+'T03:00:00'+tz);return record.startMs<=t&&t<record.endMs;});
  }
  function prepareNights(visits,geography,history){
    const end=history.dateRange.displayEnd,start=policy.homeStart,byDate=new Map();
    for(const v of visits){if(Number(v.hierarchyLevel)!==0||v.end.slice(0,10)<start||v.start.slice(0,10)>end||v.endMs<=v.startMs)continue;
      for(const day of nightDates(v)){if(day<start||day>end)continue;if(!byDate.has(day))byDate.set(day,[]);byDate.get(day).push(v);}
    }
    return dates(start,end).map(day=>{const rows=byDate.get(day)||[];const ids=rows.map(v=>v.id);if(!rows.length)return {date:day,category:'unknown',reason:'No visit recorded at 03:00 local',sourceIds:[]};
      if(rows.some((a,i)=>rows.slice(i+1).some(b=>km([a.lat,a.lon],[b.lat,b.lon])>5)))return {date:day,category:'unknown',reason:'Conflicting overnight locations',sourceIds:ids};
      const v=[...rows].sort((a,b)=>a.durationMinutes-b.durationMinutes)[0],geo=geography[String(v.cityId)],distance=km([v.lat,v.lon],policy.home),country=geo?.countryCode;
      const category=!country?'unknown':country!==policy.homeCountry?'foreign':distance>policy.domesticRadiusKm?'domestic':'base';
      return {date:day,category,reason:country?'03:00 falls inside a Google visit':'Country is not assigned',sourceIds:ids,placeId:v.placeID,country,area:geo?.cityName||'Unassigned area',homeDistanceKm:distance,longStay:v.durationMinutes>policy.longStayHours*60,visitHours:v.durationMinutes/60,lat:v.lat,lon:v.lon};
    });
  }
  function scope(state,history){
    let start=history.dateRange.displayStart,end=history.dateRange.displayEnd;
    if(state.day)start=end=state.day;
    else if(state.period){start=state.period.start.slice(0,10);end=state.period.end.slice(0,10);}
    else if(state.year!=='all'){start=state.year+'-01-01';end=state.year+'-12-31';}
    return {start:start<history.dateRange.displayStart?history.dateRange.displayStart:start,end:end>history.dateRange.displayEnd?history.dateRange.displayEnd:end};
  }
  function effectiveAir(records,reviews){return records.map(m=>C.effectiveMovement(m,reviews[m.id])).filter(m=>!m.supersededBy&&m.effectiveMode==='flying');}
  function nightSpan(morning){return {start:civil(Date.parse(morning+'T00:00:00Z')-DAY),end:morning};}
  function nightRows(prepared,air,range,includeLong=true,overrides={}){
    const airborne=new Map();for(const m of air){if(m.excluded)continue;for(const tz of new Set([offset(m.start),offset(m.end)]))for(const day of nightDates(m,tz)){if(!airborne.has(day))airborne.set(day,new Set());airborne.get(day).add(m.id);}}
    return prepared.filter(n=>n.date>=range.start&&n.date<=range.end).map(n=>{
      if(overrides[n.date])return {...n,...overrides[n.date],originalCategory:n.category,sourceLongStay:!!n.longStay,longStay:false,confirmed:true};
      const flying=[...(airborne.get(n.date)||[])];
      if(flying.length)return {...n,category:'transit',reason:'Flight overlaps 03:00 in a departure or arrival offset',flightIds:flying};
      if(!includeLong&&n.longStay)return {...n,category:'unknown',reason:'Long inferred stay omitted by your display setting'};
      return {...n};
    });
  }
  function summarize(nights,air,range){
    const counts={foreign:0,domestic:0,base:0,unknown:0,transit:0,transit_away:0};for(const n of nights)counts[n.category]++;
    // Keep air-distance scope identical to Travel & distance: each overlapping segment in full.
    const selected=air.filter(m=>C.inRange(m,range.start,range.end)),included=selected.filter(m=>!m.excluded),confirmed=included.filter(m=>m.reconstructed&&m.confirmedByUserOn&&m.flight);
    return {...counts,away:counts.foreign+counts.domestic+counts.transit_away,observed:counts.foreign+counts.domestic+counts.base,classified:counts.foreign+counts.domestic+counts.base+counts.transit_away,totalNights:nights.length,longAway:nights.filter(n=>n.longStay&&['foreign','domestic'].includes(n.category)).length,airMeters:included.reduce((a,m)=>a+m.effectiveDistanceMeters,0),airSegments:included.length,confirmedFlights:confirmed.length,heldAirSegments:selected.length-included.length,flightRows:selected};
  }
  const api={policy,km,dates,nightDates,nightSpan,prepareNights,scope,effectiveAir,nightRows,summarize};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TimelineStatistics=api;
})(typeof window==='undefined'?globalThis:window);

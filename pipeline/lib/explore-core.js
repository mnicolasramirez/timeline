'use strict';
(function(root){
  function groups(visits,geography,level,metric='days'){
    const grouped=new Map(),unassigned=[];
    for(const visit of visits){
      const geo=geography[String(visit.cityId)];
      if(!geo||(level==='region'&&!geo.regionName)){unassigned.push(visit);continue}
      const key=level==='country'?geo.countryCode:level==='region'?geo.countryCode+'.'+geo.admin1Code:String(visit.cityId);
      if(!grouped.has(key))grouped.set(key,{id:key,level,name:level==='country'?geo.countryName:level==='region'?geo.regionName:geo.cityName,country:geo.countryCode,region:geo.countryCode+'.'+geo.admin1Code,cityId:String(visit.cityId),visits:[],dates:new Set(),cities:new Map()});
      const g=grouped.get(key);g.visits.push(visit);g.dates.add(visit.start.slice(0,10));g.cities.set(String(visit.cityId),geo);
    }
    return {groups:[...grouped.values()].map(g=>{const positions=[...g.cities.values()];return {...g,lat:positions.reduce((s,c)=>s+c.lat,0)/positions.length,lon:positions.reduce((s,c)=>s+c.lon,0)/positions.length,count:metric==='days'?g.dates.size:g.visits.length,dayCount:g.dates.size,recordCount:g.visits.length}}),unassigned};
  }
  function bubble(count,max,encoding='color'){
    const weight=Math.log1p(count)/Math.log1p(Math.max(1,max));
    const mix=(a,b)=>Math.round(a+(b-a)*weight);
    return {size:encoding==='size'?Math.round(26+30*Math.sqrt(count/Math.max(1,max))):36,color:encoding==='size'?'#28634f':`rgb(${mix(158,20)},${mix(204,83)},${mix(177,63)})`,text:encoding==='size'||weight>.52?'#fff':'#173e30'};
  }
  function dayBounds(record,date){const offset=record.start.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1]||'Z';const start=Date.parse(date+'T00:00:00'+offset);return [start,start+86400000]}
  function inRange(record,start,end){const [a]=dayBounds(record,start),[,b]=dayBounds(record,end);return record.startMs<b&&record.endMs>a}
  function needsReview(m){return m.flags.some(f=>['warning','error'].includes(f.severity))}
  function effectiveMovement(m,review){
    const excluded=!!m.supersededBy||(review?review.exclude:needsReview(m));
    return {...m,effectiveMode:review?.mode||m.mode,effectiveDistanceMeters:review?.distanceMeters??m.distanceMeters,excluded,reviewed:!!review};
  }
  function totals(movements,reviews={}){
    const byMode={};let excluded=0,reviewed=0,pending=0;
    for(const m of movements){const effective=effectiveMovement(m,reviews[m.id]);if(effective.reviewed)reviewed++;if(needsReview(m)&&!effective.reviewed)pending++;if(effective.excluded){excluded++;continue}const mode=effective.effectiveMode;byMode[mode]??={distanceMeters:0,minutes:0,segments:0};byMode[mode].distanceMeters+=effective.effectiveDistanceMeters;byMode[mode].minutes+=m.durationMinutes;byMode[mode].segments++}
    return {byMode,excluded,reviewed,needsReview:pending,segments:movements.length};
  }
  function formatDistance(meters,unit='both'){
    const number=n=>new Intl.NumberFormat('en',{maximumFractionDigits:1}).format(n);
    if(unit==='mi')return `${number(meters/1609.344)} mi`;
    if(unit==='km')return `${number(meters/1000)} km`;
    return `${number(meters/1000)} km · ${number(meters/1609.344)} mi`;
  }
  function reviewDraft(fields,decision){
    if(!['include','exclude'].includes(decision))throw new Error('Choose whether to include or exclude this movement.');
    const raw=String(fields.distance??'').trim(),distanceMeters=raw===''?null:Number(raw)*1000;
    if(distanceMeters!==null&&(!Number.isFinite(distanceMeters)||distanceMeters<0||distanceMeters>50000000))throw new Error('Use a distance between 0 and 50,000 km.');
    return {mode:fields.mode,distanceMeters,exclude:decision==='exclude',reason:fields.reason||''};
  }
  const api={groups,bubble,dayBounds,inRange,needsReview,effectiveMovement,totals,formatDistance,reviewDraft};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TimelineCore=api;
})(typeof window==='undefined'?globalThis:window);

const $ = (id) => document.getElementById(id);
const initialTracks = [
  {id:"SX-001",kind:"Multirotor / unknown",type:"drone",assessment:"UNKNOWN",range:1.8,x:67,y:31,heading:315,sourceBearing:42,speed:0.16,reviewed:false},
  {id:"SX-002",kind:"Friendly test tag",type:"drone",assessment:"FRIENDLY",range:2.6,x:28,y:63,heading:45,sourceBearing:218,speed:0.11,reviewed:true},
  {id:"SX-003",kind:"Unconfirmed aerial contact",type:"object",assessment:"ELEVATED",range:3.4,x:76,y:72,heading:220,sourceBearing:301,speed:0.19,reviewed:false}
];
let tracks = structuredClone(initialTracks);
tracks.forEach(t=>{t.path=[{x:t.x,y:t.y}];if(t.type!== "aircraft")t.expiresAt=Date.now()+25000+Math.random()*15000;});
let events = [];
let selectedTrackId = null;
let nextId = 4;
let toastTimer;
let activeProtocolId=null;
let protocolTimer=null;
let protocolSeconds=10;
let pendingProtocolTimers=new Map();
let hostileAlertTrackIds=new Set();
let hostileAlertTimer=null;
let audioEnabled=false;
let audioMuted=false;
let alertVolume=0.70;
let audioContext=null;
let notifications=[];
let compassEnabled=false;
let compassListener=null;

function now(){return new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"});}
function log(message){events.unshift({time:now(),message});renderEvents();}
function notify(message,type="normal",persistent=false){
  const t=$("toast");t.textContent=message;t.className="toast "+type+" show";
  notifications.unshift({time:now(),message,type});renderNotifications();
  if(!hostileAlertTrackIds.size)playAlert(type);
  if(type=== "elevated"||type=== "unknown"){
    const radar=$("radar");if(radar){radar.classList.remove("alert-flash");void radar.offsetWidth;radar.classList.add("alert-flash");setTimeout(()=>radar.classList.remove("alert-flash"),1400);}
  }
  clearTimeout(toastTimer);
  if(!persistent)toastTimer=setTimeout(()=>t.classList.remove("show"),2400);
}
function renderCompassHeading(heading){
  const normalized=((heading%360)+360)%360;
  const cardinal=["N","NE","E","SE","S","SW","W","NW"][Math.round(normalized/45)%8];
  $("compass-heading").textContent=String(Math.round(normalized)).padStart(3,"0")+"° "+cardinal;
  $("compass-arrow").style.transform="rotate("+normalized+"deg)";
  $("compass-reading").setAttribute("aria-label","Device heading "+Math.round(normalized)+" degrees "+cardinal);
}
function handleCompassEvent(event){
  let heading;
  if(Number.isFinite(event.webkitCompassHeading))heading=event.webkitCompassHeading;
  else if(Number.isFinite(event.alpha)&&(event.absolute===true||event.type==="deviceorientationabsolute")){
    const screenAngle=screen.orientation?.angle??window.orientation??0;
    heading=360-event.alpha+screenAngle;
  }
  if(!Number.isFinite(heading))return;
  compassEnabled=true;
  renderCompassHeading(heading);
  $("enable-compass").textContent="Device compass active";
  $("enable-compass").classList.add("compass-active");
  $("enable-compass").disabled=true;
}
async function enableDeviceCompass(){
  if(!window.isSecureContext){notify("Device compass needs a secure page (HTTPS) and a supported device.","unknown");return;}
  if(!("DeviceOrientationEvent" in window)){
    notify("This browser or device does not provide a compass sensor.","unknown");return;
  }
  try{
    if(typeof DeviceOrientationEvent.requestPermission==="function"){
      const permission=await DeviceOrientationEvent.requestPermission();
      if(permission!=="granted"){notify("Compass permission was not granted.","unknown");return;}
    }
    if(compassListener)return;
    compassListener=handleCompassEvent;
    window.addEventListener("deviceorientation",compassListener,true);
    window.addEventListener("deviceorientationabsolute",compassListener,true);
    $("enable-compass").textContent="Waiting for compass…";
    notify("Waiting for the device compass sensor.","normal");
    setTimeout(()=>{
      if(!compassEnabled){
        $("enable-compass").textContent="Compass unavailable";
        notify("No absolute compass heading is available. The radar contacts remain simulated.","unknown");
      }
    },5000);
  }catch(error){
    notify("Compass access was blocked by the browser or device.","unknown");
  }
}
function badgeClass(value){return value==="FRIENDLY"?"blue":value==="ELEVATED"?"red":"amber";}
function renderRadar(){
  const radar=$("radar");radar.querySelectorAll(".blip,.flight-trails").forEach(n=>n.remove());
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("class","flight-trails");svg.setAttribute("viewBox","0 0 100 100");svg.setAttribute("aria-hidden","true");
  const defs=document.createElementNS("http://www.w3.org/2000/svg","defs");
  // Trails are intentionally simple lines: no direction arrows or pointed symbols.
  svg.append(defs);
  radar.insertBefore(svg,radar.querySelector(".radar-center"));
  renderFlightTrails();
  tracks.forEach(t=>{
    const dot=document.createElement("span");
    dot.className="blip "+(t.assessment=== "FRIENDLY"?"friendly":t.assessment=== "ELEVATED"?"elevated":"")+(t.type=== "aircraft"?" aircraft-blip":"");
    dot.dataset.track=t.id;dot.setAttribute("role","button");dot.tabIndex=0;dot.setAttribute("aria-label",t.id+" details");
    dot.addEventListener("click",()=>openTrack(t.id));
    dot.addEventListener("keydown",e=>{if(e.key=== "Enter"||e.key=== " "){e.preventDefault();openTrack(t.id);}});
    if(t.type=== "aircraft"){
      const icon=document.createElementNS("http://www.w3.org/2000/svg","svg");
      icon.setAttribute("class","aircraft-icon");icon.setAttribute("viewBox","0 0 24 24");icon.setAttribute("aria-hidden","true");
      const shape=document.createElementNS("http://www.w3.org/2000/svg","path");
      shape.setAttribute("d","M12 1.5 14.2 9.2 21.3 13v2l-7.1-1.7v6.2l2.4 1.7v1.3L12 21.3l-4.6 1.2v-1.3l2.4-1.7v-6.2L2.7 15v-2l7.1-3.8Z");
      icon.append(shape);dot.append(icon);
    }
    dot.style.left=t.x+"%";dot.style.top=t.y+"%";dot.style.setProperty("--heading",(t.heading||0)+"deg");
    dot.title=t.id+" · "+t.assessment+" · Moving heading "+Math.round(t.heading||0)+"°";radar.append(dot);
  });
}
function contactMarkup(t){return `<div class="contact-row"><div class="contact-main"><b>${escapeHtml(t.id)} · ${escapeHtml(t.kind)}</b><small>${t.range.toFixed(1)} km estimated · ${t.reviewed?"Reviewed":"Needs review"}</small></div><span class="badge ${badgeClass(t.assessment)}">${t.assessment}</span></div>`;}
function renderRecent(){ $("recent-tracks").innerHTML=tracks.slice(0,4).map(contactMarkup).join("")||'<p class="subheading">No active simulated contacts.</p>'; }
function renderMetrics(){
  $("metric-tracks").textContent=String(tracks.length).padStart(2,"0");
  $("metric-unreviewed").textContent=String(tracks.filter(t=>!t.reviewed).length).padStart(2,"0");
  const risk=tracks.some(t=>t.assessment==="ELEVATED")?"ELEVATED":tracks.some(t=>t.assessment==="UNKNOWN")?"LOW":"NOMINAL";
  $("metric-risk").textContent=risk;$("metric-risk").className=risk==="ELEVATED"?"red":risk==="LOW"?"amber":"";
}
function renderTable(){
  const query=$("track-search").value.toLowerCase();const filter=$("risk-filter").value;
  const filtered=tracks.filter(t=>(filter==="all"||t.assessment===filter)&&(t.id.toLowerCase().includes(query)||t.kind.toLowerCase().includes(query)));
  $("track-table").innerHTML=filtered.map(t=>`<tr><td><b>${escapeHtml(t.id)}</b></td><td>${escapeHtml(t.kind)}</td><td><span class="badge ${badgeClass(t.assessment)}">${t.assessment}</span></td><td>${t.range.toFixed(1)} km</td><td>${t.reviewed?"Reviewed":"Pending"}</td><td><button class="row-action" data-review="${t.id}">Details</button></td></tr>`).join("")||'<tr><td colspan="6">No matching contacts.</td></tr>';
  document.querySelectorAll("[data-review]").forEach(b=>b.addEventListener("click",()=>openTrack(b.dataset.review)));
}
function renderEvents(){
  const markup=events.length?events.map(e=>`<div class="event-item"><time>${e.time}</time>${escapeHtml(e.message)}</div>`).join(""):'<div class="event-item">No events recorded yet.</div>';
  $("recent-events").innerHTML=markup;$("all-events").innerHTML=markup;
}
function render(){renderRadar();renderRecent();renderMetrics();renderTable();renderEvents();}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function openTrack(id){
  const t=tracks.find(x=>x.id===id);if(!t)return;selectedTrackId=id;
  $("dialog-title").textContent=id;
  $("dialog-content").innerHTML=`<div class="detail-grid"><div class="detail-cell"><small>CLASSIFICATION</small><b>${escapeHtml(t.kind)}</b></div><div class="detail-cell"><small>OBJECT TYPE</small><b>${t.type==="aircraft"?"Aircraft / plane":t.type==="drone"?"Drone":"Unknown object"}</b></div><div class="detail-cell"><small>ASSESSMENT</small><b>${t.assessment}</b></div><div class="detail-cell"><small>ESTIMATED RANGE</small><b>${t.range.toFixed(1)} km</b></div><div class="detail-cell"><small>SIMULATED HEADING</small><b>${Math.round(t.heading||0)}°</b></div><div class="detail-cell"><small>SIMULATED SIGNAL BEARING</small><b>${String(Math.round(t.sourceBearing||0)).padStart(3,"0")}°</b></div><div class="detail-cell"><small>SOURCE LOCATION</small><b>Unavailable in demo</b></div><div class="detail-cell"><small>OPERATOR REVIEW</small><b>${t.reviewed?"Complete":"Pending"}</b></div><div class="detail-cell"><small>DEMO PLOT POSITION</small><b>${Math.round(t.x)} / ${Math.round(t.y)}</b></div><div class="detail-cell"><small>DATA SOURCE</small><b>Fictional simulation</b></div></div><p class="footnote">Bearing and plot data are randomly generated for display only. They are not real signal measurements, coordinates, or a source location.</p>`;
  $("mark-reviewed").textContent=t.reviewed?"Reviewed":"Mark reviewed";$("mark-reviewed").disabled=t.reviewed;
  const canTerminate=t.type=== "drone"||t.type=== "object";
  $("terminate-track").style.display=canTerminate?"inline-block":"none";
  $("track-dialog").showModal();
}
function addTrack(){
  const id="SX-"+String(nextId++).padStart(3,"0");
  const t={id,kind:"Unclassified simulated contact",type:"object",assessment:"UNKNOWN",range:Number((1+Math.random()*5).toFixed(1)),x:12+Math.random()*75,y:12+Math.random()*75,heading:Math.random()*360,sourceBearing:Math.random()*360,speed:0.12+Math.random()*0.10,expiresAt:Date.now()+18000+Math.random()*12000,reviewed:false};
  tracks.unshift(t);log("New fictional contact added: "+id);render();notify("Simulated contact added.","unknown");
  const dot=[...document.querySelectorAll(".blip")].find(el=>el.dataset.track===id);
  if(dot){dot.classList.add("blip-new");setTimeout(()=>dot.classList.remove("blip-new"),700);}
}
function scan(){
  tracks=tracks.map(t=>{
    const dx=(Math.random()*8-4);const dy=(Math.random()*8-4);
    const x=Math.max(8,Math.min(88,t.x+dx));const y=Math.max(8,Math.min(88,t.y+dy));
    const heading=dx===0&&dy===0?(t.heading||0):(Math.atan2(dy,dx)*180/Math.PI+90);
    return {...t,x,y,heading,range:Number(Math.max(.4,t.range+(Math.random()-.5)*.25).toFixed(1))};
  });
  log("Simulated scan completed; plot positions and headings refreshed.");render();notify("Simulation scan complete.");
}
function exportCsv(){
  const rows=[["Track ID","Classification","Assessment","Estimated range km","Reviewed"],...tracks.map(t=>[t.id,t.kind,t.assessment,t.range.toFixed(1),t.reviewed?"Yes":"No"])];
  const csv=rows.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(",")).join("\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="shield-x-simulated-tracks.csv";a.click();URL.revokeObjectURL(url);log("CSV export generated for simulated tracks.");notify("CSV report exported.");
}
function navigate(view){
  document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id==="view-"+view));
  document.querySelectorAll(".nav-btn").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
}
document.querySelectorAll(".nav-btn").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.view)));
document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.go)));
$("run-scan").addEventListener("click",scan);$("add-track").addEventListener("click",addTrack);
$("enable-compass").addEventListener("click",enableDeviceCompass);
$("track-search").addEventListener("input",renderTable);$("risk-filter").addEventListener("change",renderTable);
$("export-tracks").addEventListener("click",exportCsv);
$("clear-events").addEventListener("click",()=>{events=[];renderEvents();notify("Event log cleared.");});
$("mark-reviewed").addEventListener("click",e=>{if(!selectedTrackId)return;e.preventDefault();const t=tracks.find(x=>x.id===selectedTrackId);if(t){t.reviewed=true;log("Operator marked "+t.id+" as reviewed.");render();$("track-dialog").close();notify("Track marked reviewed.");}});
$("protocol-cancel").addEventListener("click",cancelProtocol);
$("protocol-approve").addEventListener("click",e=>{e.preventDefault();if(protocolTimer){clearInterval(protocolTimer);protocolTimer=null;}if(activeProtocolId){runFictionalInterference(activeProtocolId,"operator approval");$("protocol-dialog").close();}});
setInterval(addRandomTarget,49000);
$("clock").textContent=now();setInterval(()=>$("clock").textContent=now(),1000);
log("SHIELD-X v1.0 demonstration started.");log("Loaded three fictional contacts.");render();
setInterval(moveRadarTracks,250);
startAircraftPassCycle();
let passNumber=0;
function addScheduledPlane(){
  passNumber++;
  const headings=[0,45,90,135,180,225,270,315];
  const heading=headings[Math.floor(Math.random()*headings.length)];
  const radians=heading*Math.PI/180;
  const dx=Math.sin(radians);
  const dy=-Math.cos(radians);
  const id="SX-"+String(nextId++).padStart(3,"0");
  const t={
    id,
    kind:"Scheduled aircraft pass (simulated)",
    type:"aircraft",
    assessment:"UNKNOWN",
    range:Number((2+Math.random()*4).toFixed(1)),
    x:Math.abs(dx)<0.1?12+Math.random()*76:(dx>0?-8:108),
    y:Math.abs(dy)<0.1?12+Math.random()*76:(dy>0?-8:108),
    heading,
    sourceBearing:Math.random()*360,
    speed:1.4+Math.random()*0.5,
    passThrough:true,
    path:[],
    reviewed:false
  };
  t.path.push({x:t.x,y:t.y});tracks.unshift(t);render();notify("Scheduled fictional plane pass: "+id,"normal");
}
function startAircraftPassCycle(){
  setTimeout(()=>{
    if(tracks.filter(t=>t.type=== "aircraft").length===0)addScheduledPlane();
    setTimeout(startAircraftPassCycle,8000+Math.random()*4000);
  },5000);
}
function moveRadarTracks(){
  const completed=[];
  tracks.forEach(t=>{
    if(t.expiresAt&&Date.now()>=t.expiresAt){completed.push(t.id);return;}

    if(t.type!== "aircraft"&&Math.random()<0.18){
      t.heading=((t.heading||0)+(Math.random()*100-50)+360)%360;
    }

    const heading=(t.heading||0)*Math.PI/180;
    const dx=Math.sin(heading)*(t.speed||0.14);
    const dy=-Math.cos(heading)*(t.speed||0.14);
    let x=t.x+dx;let y=t.y+dy;

    if(t.passThrough){
      if(x< -10||x>110||y< -10||y>110){completed.push(t.id);return;}
    }else{
      if(x<8||x>88){x=Math.max(8,Math.min(88,x));t.heading=((180-(t.heading||0))%360+360)%360;}
      if(y<8||y>88){y=Math.max(8,Math.min(88,y));t.heading=(-(t.heading||0)%360+360)%360;}
    }

    t.x=x;t.y=y;t.path=t.path||[];t.path.push({x,y});if(t.path.length>28)t.path.shift();
    const dot=[...document.querySelectorAll(".blip")].find(el=>el.dataset.track===t.id);
    if(dot){dot.style.left=t.x+"%";dot.style.top=t.y+"%";dot.style.setProperty("--heading",t.heading+"deg");dot.title=t.id+" · "+t.assessment+" · Moving heading "+Math.round(t.heading)+"°";}
  });
  if(completed.length){
    completed.forEach(stopHostileAlert);
    tracks=tracks.filter(t=>!completed.includes(t.id));render();
  }
  else renderFlightTrails();
}
function addRandomTarget(){
  const hostile=Math.random()<0.35;
  const type=hostile?"drone":Math.random()<0.18?"aircraft":Math.random()<0.72?"drone":"object";
  if(type=== "aircraft"&&tracks.some(t=>t.type=== "aircraft"))return;

  const headings=[0,45,90,135,180,225,270,315];
  const heading=type=== "aircraft"?headings[Math.floor(Math.random()*headings.length)]:Math.random()*360;
  const radians=heading*Math.PI/180;
  const dx=Math.sin(radians);
  const dy=-Math.cos(radians);
  const id="SX-"+String(nextId++).padStart(3,"0");
  const t={
    id,
    kind:hostile?"Hostile test pattern":type==="aircraft"?"Passing aircraft (simulated)":type==="drone"?"Unclassified simulated drone":"Unclassified simulated object",
    type,
    assessment:hostile?"ELEVATED":"UNKNOWN",
    range:Number((.8+Math.random()*5).toFixed(1)),
    x:type=== "aircraft"?(Math.abs(dx)<0.1?12+Math.random()*76:(dx>0?-8:108)):(hostile?(Math.random()<.5?8:88):(12+Math.random()*76)),
    y:type=== "aircraft"?(Math.abs(dy)<0.1?12+Math.random()*76:(dy>0?-8:108)):(12+Math.random()*76),
    heading,
    sourceBearing:Math.random()*360,
    speed:type=== "aircraft"?1.4+Math.random()*0.5:hostile?0.55+Math.random()*0.35:0.12+Math.random()*0.12,
    expiresAt:type!== "aircraft"?Date.now()+18000+Math.random()*18000:undefined,
    passThrough:type=== "aircraft",
    reviewed:false
  };
  tracks.unshift(t);render();notify(hostile?"Fast hostile target detected":"New simulated target detected",hostile?"elevated":"unknown");
  log("Added fictional "+(hostile?"hostile":"unknown")+" target: "+id);
  const dot=[...document.querySelectorAll(".blip")].find(el=>el.dataset.track===id);
  if(dot){dot.classList.add("blip-new");if(hostile)dot.classList.add("hostile-blip");setTimeout(()=>dot.classList.remove("blip-new"),700);}
  if(hostile){
    startHostileAlert(t.id);
    const pendingTimer=setTimeout(()=>{
      pendingProtocolTimers.delete(t.id);
      if(tracks.some(activeTrack=>activeTrack.id===t.id))initiateProtocol(t);
      else stopHostileAlert(t.id);
    },3000);
    pendingProtocolTimers.set(t.id,pendingTimer);
  }
}

function initiateProtocol(track){
  if(!track||activeProtocolId)return;
  activeProtocolId=track.id;protocolSeconds=10;
  $("protocol-title").textContent="Hostile target "+track.id;
  $("protocol-message").textContent="Fictional response begins automatically in 10 seconds unless stood down.";
  $("protocol-countdown").textContent="10";
  notify("Hostile target "+track.id+" — response countdown active.","elevated",true);
  if(!$("protocol-dialog").open)$("protocol-dialog").showModal();
  log("Threat protocol opened for fictional target "+track.id+".");
  protocolTimer=setInterval(()=>{
    protocolSeconds--;
    $("protocol-countdown").textContent=String(protocolSeconds).padStart(2,"0");
    if(protocolSeconds<=0){clearInterval(protocolTimer);protocolTimer=null;runFictionalInterference(track.id,"automatic timeout");$("protocol-dialog").close();}
  },1000);
}

function cancelProtocol(){
  if(protocolTimer){clearInterval(protocolTimer);protocolTimer=null;}
  if(activeProtocolId){log("Operator stood down protocol for fictional target "+activeProtocolId+".");activeProtocolId=null;notify("Threat response stood down.","normal");}
}
$("protocol-dialog").addEventListener("cancel",cancelProtocol);

function runFictionalInterference(trackId,source){
  const t=tracks.find(x=>x.id===trackId);if(!t){activeProtocolId=null;stopHostileAlert(trackId);return;}
  t.hostile=false;t.assessment="UNKNOWN";
  const dot=[...document.querySelectorAll(".blip")].find(el=>el.dataset.track===trackId);
  if(dot){dot.classList.remove("hostile-blip");dot.classList.add("signal-loss");}
  log("Fictional response sequence initiated for "+trackId+" ("+source+").");
  notify("Simulated termination sequence in progress for "+trackId+".","elevated",true);
  setTimeout(()=>{
    if(dot)dot.classList.add("target-neutralized");
    setTimeout(()=>{
      tracks=tracks.filter(x=>x.id!==trackId);activeProtocolId=null;render();
      stopHostileAlert(trackId);
      log("Fictional target "+trackId+" left the simulation plot.");
      notify("Simulated termination complete: "+trackId+" removed from the demo.","normal");
    },1400);
  },2200);
}

function renderFlightTrails(){
  const svg=$("radar").querySelector(".flight-trails");if(!svg)return;
  svg.querySelectorAll(".flight-trail").forEach(line=>line.remove());
  tracks.forEach(t=>{
    if(t.type!=="aircraft"||(t.path||[]).length<2)return;
    const color=t.assessment==="FRIENDLY"?"blue":t.assessment==="ELEVATED"?"red":"amber";
    const line=document.createElementNS("http://www.w3.org/2000/svg","polyline");
    const recentPath=t.path.slice(-8);
    line.setAttribute("class","flight-trail");line.setAttribute("points",recentPath.map(p=>p.x+","+p.y).join(" "));
    line.setAttribute("stroke",color=== "blue"?"#8acbff":color=== "red"?"#ff7777":"#f2c36c");svg.append(line);
  });
}
$("terminate-track").addEventListener("click",()=>{
  if(!selectedTrackId)return;
  const t=tracks.find(x=>x.id===selectedTrackId);if(!t)return;
  if(t.type!== "drone"&&t.type!== "object")return;
  const dot=[...document.querySelectorAll(".blip")].find(el=>el.dataset.track===t.id);
  if(dot)dot.classList.add("target-neutralized");
  log("Neutralization sequence initiated for fictional "+t.type+" track "+t.id+".");
  notify("Neutralizing "+t.id+" — simulated drone/object termination in progress…");
  $("toast").classList.add("neutralizing");
  $("track-dialog").close();
  setTimeout(()=>{
    tracks=tracks.filter(x=>x.id!==t.id);
    stopHostileAlert(t.id);
    if(selectedTrackId===t.id)selectedTrackId=null;
    log("Neutralization complete for fictional track "+t.id+".");
    $("toast").classList.remove("neutralizing");
    notify("Neutralization complete: "+t.id+" removed from simulation.");
    render();
  },900);
});
function renderNotifications(){
  const target=$("notification-history");
  if(!target)return;
  target.innerHTML=notifications.length?notifications.slice(0,30).map(n=>`<div class="notification-item ${n.type}"><span class="notification-dot"></span><div><b>${escapeHtml(n.message)}</b><time>${n.time}</time></div><span class="badge ${n.type=== "elevated"?"red":n.type=== "unknown"?"amber":"blue"}">${n.type.toUpperCase()}</span></div>`).join(""):'<div class="event-item">No notifications recorded yet.</div>';
}
function playAlert(type="normal"){
  if(!audioEnabled||audioMuted)return;
  const AudioContextClass=window.AudioContext||window.webkitAudioContext;
  if(!AudioContextClass)return;
  audioContext ??= new AudioContextClass();
  if(audioContext.state=== "suspended")audioContext.resume();
  const patterns={normal:[660],unknown:[660,660],elevated:[880,660,880]};
  const frequencies=patterns[type]||patterns.normal;
  frequencies.forEach((frequency,index)=>{
    const oscillator=audioContext.createOscillator();
    const gain=audioContext.createGain();
    oscillator.type="sine";oscillator.frequency.value=frequency;
    const start=audioContext.currentTime+index*0.2;
    gain.gain.setValueAtTime(0.0001,start);
    gain.gain.exponentialRampToValueAtTime(0.12*alertVolume,start+0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001,start+0.18);
    oscillator.connect(gain);gain.connect(audioContext.destination);
    oscillator.start(start);oscillator.stop(start+0.20);
  });
}
function startHostileAlert(trackId){
  hostileAlertTrackIds.add(trackId);
  if(hostileAlertTimer)return;
  hostileAlertTimer=setInterval(()=>{
    if(hostileAlertTrackIds.size)playAlert("elevated");
    else{clearInterval(hostileAlertTimer);hostileAlertTimer=null;}
  },1600);
}
function stopHostileAlert(trackId){
  hostileAlertTrackIds.delete(trackId);
  const pendingTimer=pendingProtocolTimers.get(trackId);
  if(pendingTimer){clearTimeout(pendingTimer);pendingProtocolTimers.delete(trackId);}
  if(!hostileAlertTrackIds.size&&hostileAlertTimer){clearInterval(hostileAlertTimer);hostileAlertTimer=null;}
}
$("enable-sounds").addEventListener("click",async()=>{
  const AudioContextClass=window.AudioContext||window.webkitAudioContext;
  if(!AudioContextClass){notify("Audio alerts are not supported by this browser.","unknown");return;}
  audioContext ??= new AudioContextClass();
  if(audioContext.state=== "suspended")await audioContext.resume();
  audioEnabled=true;$("enable-sounds").textContent="Notification sounds enabled";$("enable-sounds").disabled=true;$("mute-sounds").disabled=false;
  notify("Notification sounds enabled.","normal");
});
$("mute-sounds").addEventListener("click",()=>{
  audioMuted=!audioMuted;$("mute-sounds").textContent=audioMuted?"Unmute":"Mute";
  $("mute-sounds").classList.toggle("muted",audioMuted);
});
$("alert-volume").addEventListener("input",e=>{alertVolume=Number(e.target.value)/100;});
$("clear-notifications").addEventListener("click",()=>{notifications=[];renderNotifications();});
renderNotifications();

const $ = (sel) => document.querySelector(sel);
const logEl = $("#log");
function log(line){ logEl.textContent += line + "\n"; logEl.scrollTop = logEl.scrollHeight; }
function setStatus(connected){
  const el = $("#connStatus");
  el.textContent = connected ? "Conectado" : "Desconectado";
  el.className = connected ? "badge badge--connected" : "badge badge--disconnected";
}
function clamp(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); }

let port, reader, writer, readAbort;

const btnConnect = $("#btnConnect");
const btnDisconnect = $("#btnDisconnect");
const btnSendParams = $("#btnSendParams");
const btnStart = $("#btnStart");
const btnStop = $("#btnStop");
const btnClearChart = $("#btnClearChart");

const tfInput = $("#tf");
const tVal  = $("#tVal");
const qvVal = $("#qvVal");
const pwmVal= $("#pwmVal");
const tfInfo = $("#tfInfo");

// Chart
const canvas = $("#qvChart");
const ctx = canvas.getContext("2d");
let dataT=[], dataQV=[];
let tfCurrent = parseFloat(tfInput.value)||10.0;
const MAX_POINTS = 6000;

setStatus(false);
restoreFromLocal();
resizeCanvas(); window.addEventListener("resize", ()=>{ resizeCanvas(); drawChart(); });
updateTfInfo();

btnConnect.addEventListener("click", async () => {
  try{
    if (!("serial" in navigator)){ alert("Tu navegador no soporta Web Serial."); return; }
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    writer = port.writable.getWriter();
    setStatus(true); btnConnect.disabled = true; btnDisconnect.disabled = false;
    readAbort = new AbortController(); readLoop(readAbort.signal);
    log("Conectado. Esperando datos...");
  }catch(e){ log("Error al conectar: "+e.message); }
});
btnDisconnect.addEventListener("click", async () => {
  try{
    if (reader){ reader.cancel().catch(()=>{}); }
    if (readAbort){ readAbort.abort(); }
    if (writer){ writer.releaseLock(); writer=null; }
    if (port){ await port.close(); port=null; }
    setStatus(false); btnConnect.disabled=false; btnDisconnect.disabled=true;
    log("Desconectado.");
  }catch(e){ log("Error al desconectar: "+e.message); }
});

btnSendParams.addEventListener("click", async () => {
  const tfRaw = parseFloat(tfInput.value);
  const tf = clamp(Math.round(clamp(tfRaw,1,100)*2)/2, 1, 100); // resolución 0.5 s
  tfInput.value = tf.toFixed(1);
  tfCurrent = tf; updateTfInfo();
  await sendLine(`TF:${tf.toFixed(1)}`);
  persistToLocal();
});
btnStart.addEventListener("click", async () => { clearChart(); await sendLine("START"); });
btnStop.addEventListener("click",  async () => { await sendLine("STOP"); });
btnClearChart.addEventListener("click", ()=>{ clearChart(); drawChart(); });

async function sendLine(s){
  if (!writer){ log("No conectado."); return; }
  try{ await writer.write(new TextEncoder().encode(s+"\n")); log("TX: "+s); }
  catch(e){ log("Error TX: "+e.message); }
}

async function readLoop(abortSignal){
  try{
    const textDecoder = new TextDecoderStream();
    port.readable.pipeTo(textDecoder.writable, { signal: abortSignal });
    reader = textDecoder.readable.getReader();
    while(true){
      const {value, done} = await reader.read(); if (done) break; if (!value) continue;
      for (const raw of value.split("\n")){
        const line = raw.trim(); if (!line) continue; handleLine(line);
      }
    }
  }catch(e){ if (!abortSignal.aborted) log("Error RX: "+e.message); }
}

function handleLine(line){
  if (line.startsWith("NEW_TF:")){
    const v = parseFloat(line.split(":")[1]); if (!isNaN(v)){ tfCurrent=v; updateTfInfo(); }
    log("RX: "+line); return;
  }
  if (line==="RUNNING"){ clearChart(); log("RX: RUNNING"); return; }
  if (line==="STOPPED" || line==="DONE"){ log("RX: "+line); return; }

  if (line.startsWith("T:")){
    log("RX: " + line);
    const kv={}; line.split(",").forEach(p=>{ const [k,v]=p.split(":"); if(k&&v) kv[k.trim()]=v.trim(); });
    if (kv.T)   tVal.textContent   = kv.T;
    if (kv.QV)  qvVal.textContent  = kv.QV;
    if (kv.PWM) pwmVal.textContent = kv.PWM;

    const t = parseFloat(kv.T), qv=parseFloat(kv.QV);
    if (!isNaN(t)&&!isNaN(qv)){
      dataT.push(t); dataQV.push(qv);
      if (dataT.length>MAX_POINTS){ dataT.shift(); dataQV.shift(); }
      drawChart();
    }
  }
}

// chart helpers
function resizeCanvas(){
  const dpr = window.devicePixelRatio||1, r = canvas.getBoundingClientRect();
  canvas.width = Math.max(300, Math.floor(r.width*dpr));
  canvas.height= Math.max(180, Math.floor(r.height*dpr));
  ctx.setTransform(dpr,0,0,dpr,0,0);
}
function clearChart(){ dataT=[]; dataQV=[]; }
function updateTfInfo(){
  const half = (Number.isFinite(tfCurrent)? (tfCurrent/2).toFixed(2) : "—");
  tfInfo.textContent = `TF: ${Number.isFinite(tfCurrent)?tfCurrent.toFixed(1):"—"} s • pico en TF/2: ${half} s`;
}
function drawChart(){
  const r = canvas.getBoundingClientRect(), w=r.width, h=r.height;
  ctx.clearRect(0,0,w,h);
  const padL=36,padR=12,padT=10,padB=22, plotW=w-padL-padR, plotH=h-padT-padB;

  ctx.strokeStyle="rgba(255,255,255,0.25)"; ctx.lineWidth=1;
  ctx.strokeRect(padL,padT,plotW,plotH);

  const tf = Number.isFinite(tfCurrent) ? tfCurrent : (dataT.length?Math.max(1,dataT.at(-1)):10);
  const x2px = (t)=> padL + (t/Math.max(1e-9,tf))*plotW;
  const y2px = (q)=> padT + (1 - clamp(q,0,1))*plotH;

  // grid y 0,0.5,1
  ctx.font="12px ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto";
  ctx.fillStyle="rgba(234,240,255,0.8)";
  ctx.strokeStyle="rgba(255,255,255,0.12)";
  [0,0.5,1].forEach(v=>{ const y=y2px(v); ctx.beginPath(); ctx.moveTo(padL,y); ctx.lineTo(padL+plotW,y); ctx.stroke(); ctx.fillText(v.toFixed(1),8,y+4); });
  // marker TF/2
  const xHalf=x2px(tf/2); ctx.setLineDash([6,6]); ctx.strokeStyle="rgba(255,255,255,0.35)";
  ctx.beginPath(); ctx.moveTo(xHalf,padT); ctx.lineTo(xHalf,padT+plotH); ctx.stroke(); ctx.setLineDash([]);
  // labels X
  ctx.fillText("0", padL-4, padT+plotH+16);
  ctx.fillText((tf/2).toFixed(2), xHalf-10, padT+plotH+16);
  ctx.fillText(tf.toFixed(1), padL+plotW-18, padT+plotH+16);

  // curve
  if (dataT.length>1){
    ctx.strokeStyle="#4c7fff"; ctx.lineWidth=2; ctx.beginPath();
    ctx.moveTo(x2px(dataT[0]), y2px(dataQV[0]));
    for(let i=1;i<dataT.length;i++) ctx.lineTo(x2px(dataT[i]), y2px(dataQV[i]));
    ctx.stroke();
  }
}

// local storage
function persistToLocal(){ try{ localStorage.setItem("cubic-ui", JSON.stringify({tf: tfInput.value})); }catch{} }
function restoreFromLocal(){
  try{ const raw=localStorage.getItem("cubic-ui"); if(!raw) return;
       const d=JSON.parse(raw); if (d.tf){ tfInput.value=d.tf; tfCurrent=parseFloat(d.tf)||10; updateTfInfo(); } }catch{}
}

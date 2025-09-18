// ---- Helpers UI ----
const $ = (sel) => document.querySelector(sel);
const logEl = $("#log");
function log(line){ logEl.textContent += line + "\n"; logEl.scrollTop = logEl.scrollHeight; }
function setStatus(connected){
  const el = $("#connStatus");
  if (connected){ el.textContent = "Conectado"; el.className = "badge badge--connected"; }
  else { el.textContent = "Desconectado"; el.className = "badge badge--disconnected"; }
}
function clamp(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); }

// ---- Serial state ----
let port, reader, writer, readAbort;

// ---- Controls ----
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

// ---- Chart state ----
const canvas = $("#qvChart");
const ctx = canvas.getContext("2d");
let dataT = [];
let dataQV = [];
let tfCurrent = parseFloat(tfInput.value) || 10.0;  // para escalar eje X
const MAX_POINTS = 6000; // ~100 s a 50 Hz
let needsRedraw = false;

// ---- Init ----
setStatus(false);
restoreFromLocal();
resizeCanvas();
window.addEventListener("resize", () => { resizeCanvas(); drawChart(); });
updateTfInfo();

// ---- Connect / Disconnect ----
btnConnect.addEventListener("click", async () => {
  try{
    if (!("serial" in navigator)){
      alert("Tu navegador no soporta Web Serial. Usa Chrome/Edge y abre desde http://localhost.");
      return;
    }
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });

    writer = port.writable.getWriter();
    setStatus(true);
    btnConnect.disabled = true;
    btnDisconnect.disabled = false;

    readAbort = new AbortController();
    readLoop(readAbort.signal);

    log("Conectado. Esperando datos...");
  }catch(e){
    log("Error al conectar: " + e.message);
  }
});

btnDisconnect.addEventListener("click", async () => {
  try{
    if (reader){ reader.cancel().catch(()=>{}); }
    if (readAbort){ readAbort.abort(); }
    if (writer){ writer.releaseLock(); writer = null; }
    if (port){ await port.close(); port = null; }
    setStatus(false);
    btnConnect.disabled = false;
    btnDisconnect.disabled = true;
    log("Desconectado.");
  }catch(e){
    log("Error al desconectar: " + e.message);
  }
});

// ---- Send commands ----
btnSendParams.addEventListener("click", async () => {
  const tfRaw = parseFloat(tfInput.value);
  // clamp 1..100 y cuantización a 0.5 s
  const tf = clamp(Math.round(clamp(tfRaw, 1, 100) * 2) / 2, 1, 100);
  tfInput.value = tf.toFixed(1);
  tfCurrent = tf;
  updateTfInfo();
  await sendLine(`TF:${tf.toFixed(1)}`);
  persistToLocal();
});

btnStart.addEventListener("click", async () => {
  clearChart();
  await sendLine("START");
});
btnStop .addEventListener("click", async () => { await sendLine("STOP");  });
btnClearChart.addEventListener("click", () => { clearChart(); drawChart(); });

async function sendLine(s){
  if (!writer){ log("No conectado."); return; }
  try{
    const data = new TextEncoder().encode(s + "\n");
    await writer.write(data);
    log("TX: " + s);
  }catch(e){
    log("Error TX: " + e.message);
  }
}

// ---- Reading & parsing ----
async function readLoop(abortSignal){
  try{
    const textDecoder = new TextDecoderStream();
    port.readable.pipeTo(textDecoder.writable, { signal: abortSignal });
    reader = textDecoder.readable.getReader();

    while (true){
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      const lines = value.split("\n");
      for (const raw of lines){
        const line = raw.trim();
        if (!line) continue;
        handleLine(line);
      }
    }
  }catch(e){
    if (abortSignal.aborted) return;
    log("Error RX: " + e.message);
  }
}

function handleLine(line){
  // Mensajes de estado
  if (line.startsWith("NEW_TF:")){
    const v = parseFloat(line.split(":")[1]);
    if (!isNaN(v)){ tfCurrent = v; updateTfInfo(); }
    log("RX: " + line);
    return;
  }
  if (line === "RUNNING"){ clearChart(); log("RX: RUNNING"); return; }
  if (line === "STOPPED" || line === "DONE"){ log("RX: " + line); return; }

  // Telemetría mínima: T,QV,PWM
  if (line.startsWith("T:")){
    log("RX: " + line);
    const parts = line.split(",");
    const kv = {};
    for (const p of parts){
      const [k,v] = p.split(":");
      if (k && v) kv[k.trim()] = v.trim();
    }
    if (kv["T"])   tVal.textContent   = kv["T"];
    if (kv["QV"])  qvVal.textContent  = kv["QV"];
    if (kv["PWM"]) pwmVal.textContent = kv["PWM"];

    // Plot
    const t = parseFloat(kv["T"]);
    const qv = parseFloat(kv["QV"]);
    if (!isNaN(t) && !isNaN(qv)){
      dataT.push(t);
      dataQV.push(qv);
      if (dataT.length > MAX_POINTS){ dataT.shift(); dataQV.shift(); }
      drawChart();
    }
  }
}

// ---- Chart drawing ----
function resizeCanvas(){
  // HiDPI friendly sizing
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width  = Math.max(300, Math.floor(rect.width * dpr));
  canvas.height = Math.max(180, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function clearChart(){
  dataT = [];
  dataQV = [];
}

function updateTfInfo(){
  const tf = Number.isFinite(tfCurrent) ? tfCurrent : NaN;
  const half = Number.isFinite(tf) ? (tf/2).toFixed(2) : "—";
  tfInfo.textContent = `TF: ${Number.isFinite(tf) ? tf.toFixed(1) : "—"} s • pico en TF/2: ${half} s`;
}

function drawChart(){
  const rect = canvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;

  // Clear
  ctx.clearRect(0,0,w,h);

  // Padding and axes
  const padL = 36, padR = 12, padT = 10, padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  // Frame
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.lineWidth = 1;
  ctx.strokeRect(padL, padT, plotW, plotH);

  // Scales
  const tf = Number.isFinite(tfCurrent) ? tfCurrent : (dataT.length ? Math.max(1, dataT[dataT.length-1]) : 10);
  const x2px = (t) => padL + (t / Math.max(1e-9, tf)) * plotW;
  const y2px = (qv) => padT + (1 - clamp(qv,0,1)) * plotH;

  // Grid Y (0, 0.5, 1)
  ctx.font = "12px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto";
  ctx.fillStyle = "rgba(234,240,255,0.8)";
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  [0,0.5,1].forEach(v=>{
    const y = y2px(v);
    ctx.beginPath(); ctx.moveTo(padL,y); ctx.lineTo(padL+plotW,y); ctx.stroke();
    ctx.fillText(v.toFixed(1), 8, y+4);
  });

  // TF/2 marker
  const half = tf/2;
  const xHalf = x2px(half);
  ctx.setLineDash([6,6]);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath(); ctx.moveTo(xHalf, padT); ctx.lineTo(xHalf, padT+plotH); ctx.stroke();
  ctx.setLineDash([]);

  // Labels X (0, TF/2, TF)
  ctx.fillStyle = "rgba(234,240,255,0.8)";
  ctx.fillText("0", padL-4, padT+plotH+16);
  ctx.fillText(half.toFixed(2), xHalf-10, padT+plotH+16);
  ctx.fillText(tf.toFixed(1), padL+plotW-18, padT+plotH+16);

  // Curve
  if (dataT.length > 1){
    ctx.strokeStyle = "#4c7fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x2px(dataT[0]), y2px(dataQV[0]));
    for (let i=1;i<dataT.length;i++){
      ctx.lineTo(x2px(dataT[i]), y2px(dataQV[i]));
    }
    ctx.stroke();
  }
}

// ---- Local storage ----
function persistToLocal(){
  try{ localStorage.setItem("quintic-ui-nocontrol", JSON.stringify({ tf: tfInput.value })); }catch{}
}
function restoreFromLocal(){
  try{
    const raw = localStorage.getItem("quintic-ui-nocontrol");
    if (!raw) return;
    const d = JSON.parse(raw);
    if (d.tf){ tfInput.value = d.tf; tfCurrent = parseFloat(d.tf)||10.0; updateTfInfo(); }
  }catch{}
}

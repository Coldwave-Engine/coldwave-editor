// This adapter is only applied after the builder verifies the pinned engine SHA.
const originalLoop =
  "q2=(e,t,n,r,o,i)=>{r&&(e.filter(a=>!gt(a)).forEach(a=>{if(!a.isDeleted){if(k(a)&&a.containerId&&t.has(a.containerId))return;try{wi(a,t,n,r,o,a.x+i.offsetX,a.y+i.offsetY,i);let s=oe(a,t);s&&wi(s,t,n,r,o,s.x+i.offsetX,s.y+i.offsetY,i)}catch(s){console.error(s)}}}),e.filter(a=>gt(a)).forEach(a=>{if(!a.isDeleted)try{wi(a,t,n,r,o,a.x+i.offsetX,a.y+i.offsetY,i)}catch(s){console.error(s)}}))}";
const cooperativeLoop =
  'q2=async(e,t,n,r,o,i)=>{\nif(!r)return;\nconst control=i.atelierExport;\nconst cancelled=()=>{if(control?.signal?.aborted){const error=new Error("SVG export cancelled");error.code="cancelled";throw error}control?.check?.()};\nconst pause=()=>new Promise((resolve,reject)=>{\nconst channel=new MessageChannel();\nconst finish=(aborted)=>{channel.port1.close();channel.port2.close();control?.signal?.removeEventListener("abort",abort);if(aborted){const error=new Error("SVG export cancelled");error.code="cancelled";reject(error)}else resolve()};\nconst abort=()=>finish(true);channel.port1.onmessage=()=>finish(false);\ncontrol?.signal?.addEventListener("abort",abort,{once:true});\nif(control?.signal?.aborted)abort();else channel.port2.postMessage(null);\n});\ncancelled();await pause();cancelled();\nlet rendered=0,started=performance.now();\nfor(const a of e.filter(a=>!gt(a))){\nif(!a.isDeleted){\nif(k(a)&&a.containerId&&t.has(a.containerId))continue;\ntry{wi(a,t,n,r,o,a.x+i.offsetX,a.y+i.offsetY,i);let s=oe(a,t);s&&wi(s,t,n,r,o,s.x+i.offsetX,s.y+i.offsetY,i)}catch(s){console.error(s);throw s}\n}\nif(++rendered%16===0&&performance.now()-started>=8){await pause();started=performance.now();cancelled()}\n}\nfor(const a of e.filter(a=>gt(a))){\nif(!a.isDeleted)try{wi(a,t,n,r,o,a.x+i.offsetX,a.y+i.offsetY,i)}catch(s){console.error(s);throw s}\nif(++rendered%16===0&&performance.now()-started>=8){await pause();started=performance.now();cancelled()}\n}\ncancelled();\n}';
const originalWrapper =
  "r9=async({elements:e,appState:t=mt(),files:n={},exportPadding:r,renderEmbeddables:o,exportingFrame:i,skipInliningFonts:a,reuseImages:s})=>{let{elements:d,appState:c}=io({elements:e,appState:t},null,null),l={...c,exportPadding:r};return up(d,l,n,{exportingFrame:i,renderEmbeddables:o,skipInliningFonts:a,reuseImages:s})}";
const cooperativeWrapper =
  "r9=async({elements:e,appState:t=mt(),files:n={},exportPadding:r,renderEmbeddables:o,exportingFrame:i,skipInliningFonts:a,reuseImages:s,atelierExport:f})=>{let{elements:d,appState:c}=io({elements:e,appState:t},null,null),l={...c,exportPadding:r};return up(d,l,n,{exportingFrame:i,renderEmbeddables:o,skipInliningFonts:a,reuseImages:s,atelierExport:f})}";
const replaceOne = (source, before, after) => {
  if (source.split(before).length !== 2)
    throw new Error("Pinned SVG export adapter changed; review cooperative export");
  return source.replace(before, after);
};
export function cooperativeSvgSource(source) {
  let output = replaceOne(source, originalLoop, cooperativeLoop);
  output = replaceOne(output, originalWrapper, cooperativeWrapper);
  output = replaceOne(output, "return q2(U,", "return await q2(U,");
  output = replaceOne(
    output,
    "reuseImages:r?.reuseImages??!0}",
    "reuseImages:r?.reuseImages??!0,atelierExport:r?.atelierExport}",
  );
  return output;
}

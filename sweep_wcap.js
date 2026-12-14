// 感应候客上限（走廊感应范围）寻优扫描：对不同 waitForCap 跑多种子，比较方案二/四平均等待
const{Worker,isMainThread,workerData,parentPort}=require('worker_threads');
const fs=require('fs');
const os=require('os');
// 参数：--seeds=2000 --wmin=2 --wmax=6 --caps=0,1,2,3,4,5,6,8,10 [--rate=12]
const ARG=Object.fromEntries(process.argv.slice(2).map(s=>s.replace(/^--/,"").split("=")));
const BASE={floors:15,elevCount:2,capacity:10,speed:1.5,doorTime:3,perPerson:2,
  ratePerMin:ARG.rate!==undefined?+ARG.rate:12,mode:"mix",duration:600,pressDelay:1.5,
  fpRate:0.01,fnRate:0.03,detectDelay:4,accuracy:0.9,
  walkMin:ARG.wmin!==undefined?+ARG.wmin:2,
  walkMax:ARG.wmax!==undefined?+ARG.wmax:6,
  waitForCap:5,doorMove:2,emptyStopCap:3,dt:0.1};
const CAPS=(ARG.caps||"0,1,2,3,4,5,6,8,10").split(",").map(Number);
const TOTAL=+ARG.seeds||2000;

if(!isMainThread){
  const E=new Function(workerData.engine+"\n;return {Sim,genSchedule,mulberry32,cloneSchedule,computeStats};")();
  const rows=[];
  for(let seed=workerData.start;seed<=workerData.end;seed++){
    for(const cap of workerData.caps){
      const cfg=Object.assign({},workerData.base,{waitForCap:cap,seed});
      const sched=E.genSchedule(cfg,E.mulberry32(cfg.seed));
      for(const sc of[1,2,4]){
        const sim=new E.Sim(cfg,sc,E.mulberry32(cfg.seed*10+sc),E.cloneSchedule(sched,sc));
        while(!sim.finished&&sim.t<cfg.duration+3600)sim.step();
        const s=E.computeStats(sim);
        rows.push([seed,cap,sc,+s.avgWait.toFixed(3),sim.finished&&s.n===sched.length?1:0]);
      }
    }
  }
  parentPort.postMessage(rows);
  return;
}

const html=fs.readFileSync('elevator_sim.html','utf8');
const scripts=[...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const engine=scripts[0]+"\n"+scripts[1];
const NW=Math.min(14,os.cpus().length),chunk=Math.ceil(TOTAL/NW);
let fin=0,spawned=0;const all=[];
const t0=Date.now();
for(let w=0;w<NW;w++){
  const start=w*chunk+1,end=Math.min(TOTAL,(w+1)*chunk);
  if(start>end)break;
  spawned++;
  const worker=new Worker(__filename,{workerData:{engine,base:BASE,caps:CAPS,start,end}});
  worker.on('message',rows=>{all.push(...rows);});
  worker.on('error',e=>{console.error(e);process.exit(1);});
  worker.on('exit',()=>{
    if(++fin<spawned)return;
    // 聚合：cap × scheme
    const bad=all.filter(r=>!r[4]).length;
    console.log(`步行 ${BASE.walkMin}-${BASE.walkMax}s, ${TOTAL} 种子, 异常 ${bad}/${all.length}, 耗时 ${((Date.now()-t0)/1000).toFixed(0)}s`);
    console.log("候客上限 | 方案二等待 | 方案四等待 | （方案一基准见下行）");
    const base1=all.filter(r=>r[2]===1&&r[1]===CAPS[0]).map(r=>r[3]);
    const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
    console.log("方案一（与候客上限无关）: "+mean(base1).toFixed(2)+"s");
    let bestCap=null,bestV=Infinity;
    for(const cap of CAPS){
      const s2=all.filter(r=>r[1]===cap&&r[2]===2).map(r=>r[3]);
      const s4=all.filter(r=>r[1]===cap&&r[2]===4).map(r=>r[3]);
      const m2=mean(s2),m4=mean(s4);
      if(m2<bestV){bestV=m2;bestCap=cap;}
      console.log(`${String(cap).padStart(3)}s    |  ${m2.toFixed(2)}s  |  ${m4.toFixed(2)}s`);
    }
    console.log(`>> 方案二最优候客上限: ${bestCap}s（平均等待 ${bestV.toFixed(2)}s）`);
  });
}

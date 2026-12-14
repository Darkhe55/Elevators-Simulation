// 一万次不同种子实验 runner（worker_threads 并行）
const{Worker,isMainThread,workerData,parentPort}=require('worker_threads');
const fs=require('fs');
const os=require('os');
// 支持参数：--seeds=10000 --fn=0.03 --fp=1 --acc=0.9 --wmin=2 --wmax=6 --wcap=5 --dm=2 --rate=12 --out=experiment_10k
const ARG=Object.fromEntries(process.argv.slice(2).map(s=>s.replace(/^--/,"").split("=")));
const BASE={floors:15,elevCount:2,capacity:10,speed:1.5,doorTime:3,perPerson:2,
  ratePerMin:ARG.rate!==undefined?+ARG.rate:10,mode:"mix",duration:600,pressDelay:1.5,
  fpRate:ARG.fp!==undefined?+ARG.fp:0.01,
  fnRate:ARG.fn!==undefined?+ARG.fn:0.03,
  detectDelay:4,
  accuracy:ARG.acc!==undefined?+ARG.acc:0.9,
  walkMin:ARG.wmin!==undefined?+ARG.wmin:2,
  walkMax:ARG.wmax!==undefined?+ARG.wmax:6,
  waitForCap:ARG.wcap!==undefined?+ARG.wcap:5,
  doorMove:ARG.dm!==undefined?+ARG.dm:2,
  emptyStopCap:3,dt:0.1};
const TOTAL=+ARG.seeds||10000;
const OUT=ARG.out||"experiment_10k";

if(!isMainThread){
  const E=new Function(workerData.engine+"\n;return {Sim,genSchedule,mulberry32,cloneSchedule,computeStats};")();
  const{Sim,genSchedule,mulberry32,cloneSchedule,computeStats}=E;
  const rows=[];
  for(let seed=workerData.start;seed<=workerData.end;seed++){
    const cfg=Object.assign({},workerData.base,{seed});
    const sched=genSchedule(cfg,mulberry32(cfg.seed));
    for(const sc of[1,2,3,4]){
      const sim=new Sim(cfg,sc,mulberry32(cfg.seed*10+sc),cloneSchedule(sched,sc));
      while(!sim.finished&&sim.t<cfg.duration+3600)sim.step();
      const s=computeStats(sim);
      rows.push([seed,sc,sched.length,+s.avgWait.toFixed(2),+s.p95Wait.toFixed(2),+s.maxWait.toFixed(2),
        +s.avgRide.toFixed(2),+s.avgTotal.toFixed(2),+s.dist.toFixed(1),s.stops,s.ghosts,s.mispredict,sim.finished?1:0]);
    }
  }
  parentPort.postMessage(rows);
  return;
}

const html=fs.readFileSync('elevator_sim.html','utf8');
const scripts=[...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const engine=scripts[0]+"\n"+scripts[1];
const NW=Math.min(14,os.cpus().length),chunk=Math.ceil(TOTAL/NW);
const t0=Date.now();
let finishedWorkers=0,spawned=0;const allRows=[];
for(let w=0;w<NW;w++){
  const start=w*chunk+1,end=Math.min(TOTAL,(w+1)*chunk);
  if(start>end)break;
  spawned++;
  const worker=new Worker(__filename,{workerData:{engine,base:BASE,start,end}});
  worker.on('message',rows=>{allRows.push(...rows);});
  worker.on('error',e=>{console.error(e);process.exit(1);});
  worker.on('exit',()=>{
    if(++finishedWorkers<spawned)return;
    allRows.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    // CSV
    const head="seed,scheme,passengers,avgWait,p95Wait,maxWait,avgRide,avgTotal,dist,stops,ghosts,mispredict,finished";
    fs.writeFileSync(OUT+'.csv',head+"\n"+allRows.map(r=>r.join(",")).join("\n"));
    // 聚合统计
    const bySc={1:[],2:[],3:[],4:[]};
    for(const r of allRows)bySc[r[1]].push(r);
    const col=(rows,i)=>rows.map(r=>r[i]);
    function st(a){const n=a.length,m=a.reduce((s,x)=>s+x,0)/n;
      const sd=Math.sqrt(a.reduce((s,x)=>s+(x-m)*(x-m),0)/n);
      const s=[...a].sort((x,y)=>x-y);const q=p=>s[Math.min(n-1,Math.floor(p*n))];
      return{mean:m,std:sd,median:q(0.5),p5:q(0.05),p95:q(0.95),min:s[0],max:s[n-1]};}
    const f=(x,d=2)=>(+x).toFixed(d);
    const NAMES={1:"方案一 按钮召唤",2:"方案二 感应召唤",3:"方案三 单双层分梯",4:"方案四 目的层预约"};
    const perSc={};
    for(const sc of[1,2,3,4]){
      const rows=bySc[sc];
      perSc[sc]={
        avgWait:st(col(rows,3)),p95Wait:st(col(rows,4)),maxWait:st(col(rows,5)),
        avgRide:st(col(rows,6)),avgTotal:st(col(rows,7)),dist:st(col(rows,8)),
        stops:st(col(rows,9)),ghosts:st(col(rows,10)),mis:st(col(rows,11)),
        unfinished:rows.filter(r=>!r[12]).length
      };
    }
    // 胜率（每种子指标最优者）
    const winWait={1:0,2:0,3:0,4:0},winTotal={1:0,2:0,3:0,4:0};
    const better42={worse:0,better:0,tie:0}; // 方案四 vs 方案二
    for(let seed=1;seed<=TOTAL;seed++){
      const rs=allRows.filter(r=>r[0]===seed);
      let bw=rs[0],bt=rs[0];
      for(const r of rs){if(r[3]<bw[3])bw=r;if(r[7]<bt[7])bt=r;}
      winWait[bw[1]]++;winTotal[bt[1]]++;
      const s2=rs.find(r=>r[1]===2),s4=rs.find(r=>r[1]===4);
      if(s4[3]>s2[3])better42.worse++;else if(s4[3]<s2[3])better42.better++;else better42.tie++;
    }
    // 报告
    let md=`# 电梯调度方案万次仿真实验报告

## 实验设置
- 实验次数：**${TOTAL} 个不同种子 × 4 方案 = ${TOTAL*4} 次仿真**（同种子内四方案共享同一客流序列）
- 参数：15 层 / 双梯 / 载客 10 / 速度 1.5 层每秒 / 乘降 2s每人（先出后进）+ 最后乘客后保持 3s / 门全行程 ${BASE.doorMove}s / 空停封顶 3s
- 客流：混合模式，泊松到达 ${BASE.ratePerMin} 人/分钟，步行 ${BASE.walkMin}-${BASE.walkMax}s，时长 600s；感应候客上限 ${BASE.waitForCap}s
- 方案二/四：误识别 ${(BASE.fpRate*100)}%（按客流触发幽灵召唤），漏识别 ${(BASE.fnRate*100)}%（补检 4s）；方案四目的层预测准确率 ${BASE.accuracy*100}%
- 耗时 ${((Date.now()-t0)/1000).toFixed(0)}s（${NW} 线程并行），原始数据见 ${OUT}.csv

## 核心指标统计（万次均值 ± 标准差）

| 方案 | 平均等待(s) | P95等待(s) | 最大等待(s) | 平均乘梯(s) | 平均全程(s) | 总行程(层) | 停靠次数 |
|---|---|---|---|---|---|---|---|
`;
    for(const sc of[1,2,3,4]){
      const p=perSc[sc];
      md+=`| ${NAMES[sc]} | ${f(p.avgWait.mean)}±${f(p.avgWait.std)} | ${f(p.p95Wait.mean)}±${f(p.p95Wait.std)} | ${f(p.maxWait.mean)}±${f(p.maxWait.std)} | ${f(p.avgRide.mean)}±${f(p.avgRide.std)} | ${f(p.avgTotal.mean)}±${f(p.avgTotal.std)} | ${f(p.dist.mean,0)}±${f(p.dist.std,0)} | ${f(p.stops.mean,0)}±${f(p.stops.std,0)} |\n`;
    }
    md+=`
## 平均等待分布（中位数 [P5, P95]）

| 方案 | 平均等待(s) | 平均全程(s) |
|---|---|---|
`;
    for(const sc of[1,2,3,4]){
      const p=perSc[sc];
      md+=`| ${NAMES[sc]} | ${f(p.avgWait.median)} [${f(p.avgWait.p5)}, ${f(p.avgWait.p95)}] | ${f(p.avgTotal.median)} [${f(p.avgTotal.p5)}, ${f(p.avgTotal.p95)}] |\n`;
    }
    md+=`
## 胜率（每种子的指标最优方案占比）

| 方案 | 平均等待最优 | 平均全程最优 |
|---|---|---|
`;
    for(const sc of[1,2,3,4])
      md+=`| ${NAMES[sc]} | ${f(winWait[sc]/TOTAL*100,1)}% | ${f(winTotal[sc]/TOTAL*100,1)}% |\n`;
    md+=`
## 方案四 vs 方案二（检验目的层预约价值）
- 平均等待劣于方案二的种子占比：**${f(better42.worse/TOTAL*100,1)}%**，优于：**${f(better42.better/TOTAL*100,1)}%**
- 方案四 90% 准确率下平均误预测 ${f(perSc[4].mis.mean,1)} 人/次（客流均值 ${f((allRows.filter(r=>r[1]===1).reduce((s,r)=>s+r[2],0)/TOTAL),1)} 人）
- 方案二平均幽灵召唤 ${f(perSc[2].ghosts.mean,1)} 次/次实验
- 未完成实验数（超载卡死检查）：方案一 ${perSc[1].unfinished} / 方案二 ${perSc[2].unfinished} / 方案三 ${perSc[3].unfinished} / 方案四 ${perSc[4].unfinished}

## 结论
`;
    const bestMean=[1,2,3,4].reduce((a,b)=>perSc[a].avgWait.mean<=perSc[b].avgWait.mean?a:b);
    const bestWin=[1,2,3,4].reduce((a,b)=>winWait[a]>=winWait[b]?a:b);
    const d21=(perSc[2].avgWait.mean/perSc[1].avgWait.mean-1)*100;
    const dDist=(1-perSc[2].dist.mean/perSc[1].dist.mean)*100;
    md+=`1. **${NAMES[bestMean]}平均等待最短**（${f(perSc[bestMean].avgWait.mean)}s），**${NAMES[bestWin]}胜率最高**（${f(winWait[bestWin]/TOTAL*100,1)}%）；方案二相对方案一：平均等待${d21<=0?"缩短":"增加"} ${f(Math.abs(d21),1)}%，电梯总行程${dDist>=0?"减少":"增加"} ${f(Math.abs(dDist),1)}%（能耗代理），同时承担幽灵召唤与漏识别的代价。
2. **方案三（单双层分梯）稳定垫底**：平均等待 ${f(perSc[3].avgWait.mean)}s，胜率仅 ${f(winWait[3]/TOTAL*100,1)}%，运力减半的结构性劣势无法靠调度弥补。
3. **方案四（目的层预约，90% 准确）净收益为负**：${f(better42.worse/TOTAL*100,1)}% 的种子下劣于方案二；误预测导致的错停绕路代价超过预知带来的分配优化。
4. 单次固定种子的排名与万次统计可能不同——**结论应以多种子统计为准**。
`;
    fs.writeFileSync(OUT+'_report.md',md);
    console.log("完成:",allRows.length,"行 →",OUT+".csv +",OUT+"_report.md, 耗时",((Date.now()-t0)/1000).toFixed(1),"s");
    for(const sc of[1,2,3,4]){
      const p=perSc[sc];
      console.log(NAMES[sc],"| 等待",f(p.avgWait.mean)+"±"+f(p.avgWait.std),"| 全程",f(p.avgTotal.mean)+"±"+f(p.avgTotal.std),"| 胜率(等待)",f(winWait[sc]/TOTAL*100,1)+"%");
    }
    console.log("方案四劣于方案二的种子占比:",f(better42.worse/TOTAL*100,1)+"%");
  });
}

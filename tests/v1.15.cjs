// node tests/v1.15.cjs [chrome|msedge]。虚构两个项目，验证箭头与任务归属、日期及分享范围相互独立。
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const record=text=>text.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const raw=record(html),start=Date.UTC(2027,2,1)/86400000;
const day=d=>start+d-1,iso=d=>new Date(day(d)*86400000).toISOString().slice(0,10);
const projects=[{id:'p1',name:'舞台工程'},{id:'p2',name:'灯光工程'}];
const stage={id:'stage',p:'p1',title:'舞台搭建',status:'进行中',a:day(1),b:day(14)};
const tune={id:'tune',p:'p2',title:'灯光调试',status:'未开始',a:day(8),b:day(13),note:'私密备注'};
const lamp={id:'lamp',p:'p2',title:'首次试灯',status:'未开始',parent:'tune',a:day(9),b:day(9),follow:false};
const items=[stage,tune,lamp],view={start,span:17,months:0};
const arrow={id:'one',from:'stage',day:day(5),to:'tune'},second={...arrow,id:'two',to:'lamp'};
const plan={projects,items,view,arrows:[arrow,second]};
const file=plan=>html.replace(raw,()=>JSON.stringify({...JSON.parse(raw),plan}));
const open=(p,id='stage')=>p.press('.hit[data-key="'+id+'"]:not(.tag)','Enter');
const act=(p,k)=>p.click('#pop [data-act="'+k+'"]:visible');
const undo=p=>p.keyboard.press('Control+z'),redo=p=>p.keyboard.press('Control+Shift+z');
const submit=p=>p.keyboard.press('Control+Enter'),esc=p=>p.keyboard.press('Escape');
const count=p=>p.locator('#arrowLayer .arrow').count();
async function download(p,selector){
  const [d]=await Promise.all([p.waitForEvent('download'),p.click(selector)]);
  const data=fs.readFileSync(await d.path());await d.delete();
  return data;
}
const copy=async p=>(await download(p,'#download')).toString();
const snapshot=async p=>JSON.parse(record(await copy(p))).plan;
const line=(p,id)=>p.getAttribute('.arrow[data-arrow="'+id+'"] .wire','d');
async function edit(p,id,a,b){
  await open(p,id);await p.fill('#from',iso(a));
  if(b)await p.fill('#to',iso(b));
}
async function creation(p,show){
  const initial={projects,items,view};
  await show(file(initial));
  const r=await p.locator('.period[data-key=stage]').boundingBox();
  const x=r.x+8,y=r.y+r.height*4.5/14;
  const add=async()=>{
    await p.mouse.click(x,y);await p.click('#arrows [data-act=arrow]:not([data-arrow])');
    assert.equal(await p.inputValue('#arrowDay'),iso(5));
    assert.equal(await p.inputValue('#arrowProject'),'p2');
    assert.equal(await p.locator('#arrowProject option').count(),1);
  };
  await add();await p.selectOption('#arrowTarget','lamp');await esc(p);
  await add();await p.mouse.click(8,8);
  assert.ok(await p.isDisabled('#undo'));assert.deepEqual(await snapshot(p),initial);
  await add();assert.match(await p.innerText('#arrowPreview'),/03-05.*舞台搭建.*灯光工程.*灯光调试.*整项任务/s);
  await submit(p);
  await add();assert.ok(await p.isDisabled('#arrowForm [type=submit]'));
  await p.selectOption('#arrowTarget','lamp');
  assert.match(await p.innerText('#arrowPreview'),/首次试灯.*单日子任务.*03-09/s);
  await submit(p);assert.equal(await count(p),2);
  const created=await snapshot(p),[one,two]=created.arrows;
  assert.deepEqual(created,{...plan,arrows:[{...arrow,id:one.id},{...second,id:two.id}]});
  // 同一起点的共线区可挑选具体箭头。点开再关闭不产生历史。
  await p.mouse.click(x+85,y);
  assert.equal(await p.locator('#pop [data-act=choose]').count(),2);
  await p.click('#pop [data-arrow="'+two.id+'"]');assert.equal(await p.inputValue('#arrowTarget'),'lamp');await esc(p);
  await open(p,'lamp');await p.click('#arrows [data-arrow]');
  await p.fill('#arrowDay',iso(7));await p.selectOption('#arrowTarget','tune');await submit(p);
  assert.deepEqual((await snapshot(p)).arrows,[one,{...two,day:day(7),to:'tune'}]);
  await undo(p);await open(p);await p.locator('#arrows [data-arrow]').first().click();
  await act(p,'delete');assert.deepEqual(await snapshot(p),{...created,arrows:[two]});
  await undo(p);assert.deepEqual(await snapshot(p),created);
  await open(p);await p.fill('#title','未确认草稿');await p.click('#arrows [data-act=arrow]:not([data-arrow])');
  assert.match(await p.innerText('#edit .error'),/完成/);await esc(p);
  await p.keyboard.down('Shift');await p.mouse.click(x,y);await p.keyboard.up('Shift');
  assert.equal(await p.inputValue('#association'),'stage');assert.equal(await p.inputValue('#from'),iso(5));await esc(p);
  assert.deepEqual(await snapshot(p),created);
}
async function movement(p,show){
  await show(file(plan));
  const wires=async()=>[await line(p,'one'),await line(p,'two')];
  const initial=await wires();
  await edit(p,'stage',3,16);assert.ok(await p.isHidden('#arrowImpact'));await submit(p);
  assert.deepEqual(await wires(),initial);
  await edit(p,'stage',6,16);assert.match(await p.innerText('#arrowImpact'),/工期外.*03-05/);await submit(p);
  assert.equal(await p.locator('.arrow.outside').count(),2);
  assert.deepEqual((await snapshot(p)).arrows,plan.arrows);
  await show(await copy(p));assert.equal(await p.locator('.arrowWarning').count(),1);
  await edit(p,'stage',5,16);assert.ok(await p.isHidden('#arrowImpact'));await submit(p);
  assert.equal(await p.locator('.arrowWarning,.arrow.outside').count(),0);
  await edit(p,'tune',7,12);await submit(p);
  const moved=await wires();assert.notEqual(moved[0],initial[0]);assert.equal(moved[1],initial[1]);
  await edit(p,'lamp',10);await submit(p);
  const final=await wires();assert.equal(final[0],moved[0]);assert.notEqual(final[1],moved[1]);
  assert.deepEqual((await snapshot(p)).arrows,plan.arrows);
  await edit(p,'lamp',7);await submit(p);
  const tips=await p.locator('.arrow .tip').evaluateAll(paths=>paths.map(el=>el.getBoundingClientRect().y));
  assert.ok(Math.abs(tips[0]-tips[1])>10,'同日的主任务和单日子任务应能分辨');
  // 主任务移动时也预警跟随子任务的固定起点。Esc 撤回预览，松手再整体撤销。
  const child={...stage,id:'audio',parent:'stage',title:'音响安装',a:day(4),b:day(7)};
  const childPlan={...plan,items:[...items,child],arrows:[{...arrow,from:'audio'}]};
  await show(file(childPlan));
  const r=await p.locator('.period[data-key=stage]').boundingBox();
  const x=r.x+8,y=r.y+r.height*1.5/14;
  for(const cancel of [true,false]){
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,y+r.height*2/14,{steps:6});
    assert.match(await p.innerText('#float'),/工期外.*03-05/);
    if(cancel)await esc(p);
    await p.mouse.up();
    if(!cancel){
      assert.equal(await p.locator('.arrowWarning').count(),1);
      assert.deepEqual((await snapshot(p)).arrows,childPlan.arrows);await undo(p);
    }
    assert.deepEqual(await snapshot(p),childPlan);
  }
}
async function changes(p,show){
  await show(file(plan));
  await open(p,'lamp');await act(p,'delete');await act(p,'remove');
  assert.deepEqual((await snapshot(p)).arrows,[arrow]);await undo(p);
  assert.deepEqual(await snapshot(p),plan);
  await open(p);await act(p,'delete');await act(p,'remove');
  assert.equal(await count(p),0);assert.ok(!(await snapshot(p)).arrows);await undo(p);
  assert.deepEqual(await snapshot(p),plan);
  await open(p,'tune');await act(p,'delete');await act(p,'keep');
  assert.deepEqual((await snapshot(p)).arrows,[second]);await undo(p);
  await open(p);await p.selectOption('#owner','p2');
  assert.match(await p.innerText('#arrowImpact'),/解除 2 条/);await submit(p);
  assert.ok(!(await snapshot(p)).arrows);await undo(p);assert.deepEqual(await snapshot(p),plan);
  const project='.colhead[data-p=p2]';
  await p.click(project+' .config');await act(p,'delete');await act(p,'confirm');
  assert.equal(await count(p),0);await undo(p);assert.deepEqual(await snapshot(p),plan);
  await p.click(project+' .config');await act(p,'fold');assert.equal(await count(p),0);
  const stroke=()=>p.locator('.tag .title').first().evaluate(el=>getComputedStyle(el).webkitTextStrokeWidth);
  assert.ok(await p.isHidden('.arrow-key'));
  assert.equal(await stroke(),'0px');
  await p.click('#restoreProjects');assert.equal(await count(p),2);
  assert.ok(await p.isVisible('.arrow-key'));
  assert.equal(await stroke(),'4px');
  await p.click(project+' .config');await p.fill('#projectTitle','新灯光组');await submit(p);
  await p.press(project+' .name','Alt+ArrowLeft');
  assert.match(await p.getAttribute('.arrow .tip','d'),/l8 /);
  await open(p);assert.match(await p.innerText('#arrows'),/新灯光组/);await esc(p);
  const updated=await copy(p),reordered=JSON.parse(record(updated)).plan;
  assert.deepEqual(reordered.arrows,plan.arrows);assert.equal(reordered.projects[0].id,'p2');
  await show(updated);
  const path=await line(p,'one');await p.click('#less');
  assert.notEqual(await line(p,'one'),path);
  await p.setViewportSize({width:320,height:760});
  // 先让 ResizeObserver 排完新列宽，再检查滚动后起点与任务线的距离。
  await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await p.evaluate(()=>document.querySelector('#scroller').scrollLeft=1000);
  const offset=await p.evaluate(()=>{
    const s=document.querySelector('.period[data-key=stage]').getBoundingClientRect();
    const a=document.querySelector('.arrow circle').getBoundingClientRect();
    return a.x+a.width/2-s.x-s.width/2;
  });
  assert.ok(Math.abs(offset+4)<1);
  await p.setViewportSize({width:1380,height:840});
  await p.click('#filter');await act(p,'doing');assert.equal(await count(p),0);
  await open(p);assert.doesNotMatch(await p.innerText('#arrows'),/新灯光组|灯光调试|首次试灯/);await esc(p);
  await show(html);await p.click('#importPlan');
  const select=text=>p.setInputFiles('#importFile',{name:'灯光.html',mimeType:'text/html',buffer:Buffer.from(text)});
  for(const a of [{...arrow,from:'missing'},{...arrow,to:'stage'},{...arrow,to:'missing'},{...arrow,day:1.5},{...arrow,id:'p1'}]){
    await select(file({...plan,arrows:[a]}));await p.waitForSelector('#importError:not(:empty)');
    assert.match(await p.innerText('#importError'),/箭头/);assert.ok(await p.isDisabled('#importApply'));
  }
  await select(updated);await p.waitForSelector('#importPreview');
  assert.match(await p.innerText('#importPreview'),/2 条跨项目箭头/);
  await p.click('#importApply');assert.deepEqual(await snapshot(p),reordered);
  await undo(p);assert.equal(await count(p),0);await redo(p);assert.deepEqual(await snapshot(p),reordered);
}
async function sharing(p,show){
  // 读取实际印在预览中的文字，统计连线。逐页对照 PNG 字节与 PDF 内的 JPEG。
  await p.addInitScript(()=>{
    const ctx=CanvasRenderingContext2D.prototype;
    for(const op of ['fillRect','fillText','stroke']){
      const draw=ctx[op];
      ctx[op]=function(...args){
        if(this.canvas.id==='shareCanvas'){
          if(op==='fillRect'&&args[0]===0&&args[1]===0)window.sheet={lines:[],wires:0};
          if(op==='fillText')window.sheet.lines.push(args[0]);
          if(op==='stroke'&&args[0] instanceof Path2D)window.sheet.wires++;
        }
        return draw.apply(this,args);
      };
    }
  });
  async function pages(){
    const labels=[],images=[];
    const bytes=async type=>Buffer.from(await p.locator('#shareCanvas').evaluate((c,t)=>
      c.toDataURL('image/'+t,.95).split(',')[1],type),'base64');
    for(;;){
      const {lines,wires}=await p.evaluate(()=>window.sheet);
      const body=lines.join('|');
      assert.doesNotMatch(body,/私密备注|stage|tune|lamp/);
      labels.push({body,wires});
      images.push(await bytes('jpeg'));
      assert.ok((await download(p,'#sharePng')).equals(await bytes('png')));
      if(await p.isDisabled('[data-act=forward]'))break;
      await act(p,'forward');
    }
    const pdf=await download(p,'#sharePdf');
    assert.equal((pdf.toString('latin1').match(/\/Type \/Page /g)||[]).length,images.length);
    let pos=0;
    for(const image of images){
      pos=pdf.indexOf(image,pos);assert.ok(pos>=0);pos+=image.length;
    }
    return labels;
  }
  const isolated=async()=>{
    for(const {wires,body} of await pages()){
      assert.equal(wires,0);
      assert.doesNotMatch(body,/灯光|首次试灯|→|←|工期外/);
    }
  };
  await show(file(plan));await p.click('#exportPlan');
  const same=await pages();assert.equal(same.length,1);assert.equal(same[0].wires,2);
  await act(p,'custom');await p.fill('#shareStart',iso(6));
  assert.equal((await pages())[0].wires,0);await esc(p);
  await p.click('#filter');await act(p,'doing');await p.click('#exportPlan');await isolated();
  // 任务缩到一天后，固定起点不变。重新打开和导出仍保留两条箭头及原起点日。
  await show(file(plan));
  await edit(p,'stage',6,6);await submit(p);
  const shortened=await copy(p);await show(shortened);
  assert.ok(await p.isVisible('.point[data-key=stage]'));
  assert.equal(await p.locator('.arrow.outside').count(),2);
  assert.deepEqual((await snapshot(p)).arrows,plan.arrows);
  await p.click('#exportPlan');
  const [oneDay]=await pages();
  assert.equal(oneDay.wires,2);
  assert.match(oneDay.body,/舞台搭建.*03\/05 工期外 → T01、N02/);
  await act(p,'custom');await p.fill('#shareStart',iso(6));
  const [trimmed]=await pages();
  assert.equal(trimmed.wires,0);
  assert.doesNotMatch(trimmed.body,/03\/05|→|←|箭头/);
  const remote={...plan,items:[stage,{...tune,a:day(30),b:day(35)},{...lamp,a:day(32),b:day(32)}],view:{...view,span:46}};
  await show(file(remote));await p.click('#exportPlan');
  const result=await pages();
  assert.equal(result.length,2);
  assert.match(result[0].body,/T01.*舞台搭建.*03\/05 → T02、N01.*见第 2 页/);
  assert.match(result[1].body,/T02.*灯光调试.*← T01.*03\/05.*见第 1 页/);
  assert.match(result[1].body,/N01.*首次试灯.*← T01.*03\/05.*见第 1 页/);
  // 加长两端名称，强制出现索引，排除另一项目后正文与索引都不得残留互引。
  const long=remote.items.map(o=>({...o,title:o.title.repeat(32)}));
  await show(file({...remote,items:long}));await p.click('#exportPlan');
  const index=(await pages()).filter(s=>s.body.includes('名称索引')).map(s=>s.body).join('');
  assert.match(index,/→ T02、N01/);assert.match(index,/← T01/);
  await p.click('#shareProjects > summary');await p.uncheck('#shareList input[value=p2]');
  await isolated();
}
async function readOnly(p){
  const path=require('node:path'),os=require('node:os'),{pathToFileURL}=require('node:url');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dayrill-arrows-'));
  const name=path.join(dir,'demo.html'),content=file(plan);
  fs.writeFileSync(name,content);
  try{
    await p.goto(pathToFileURL(name).href);await p.click('#closeChoice');
    await open(p);assert.match(await p.innerText('#arrows'),/整项任务.*灯光调试.*单日子任务.*首次试灯/s);
    assert.equal(await p.locator('#arrows button').count(),0);await esc(p);
    const r=await p.locator('.period[data-key=stage]').boundingBox();
    await p.mouse.click(r.x+90,r.y+r.height*4.5/14);
    assert.match(await p.innerText('#pop'),/只读.*跨项目箭头/s);await esc(p);
    assert.ok(await p.isDisabled('#undo'));assert.equal(fs.readFileSync(name,'utf8'),content);
    await p.goto('about:blank');
  }finally{fs.unlinkSync(name);fs.rmdirSync(dir)}
}
async function test(channel){
  const browser=await chromium.launch({channel,headless:true});
  try{
    const p=await browser.newPage({offline:true,viewport:{width:1380,height:840}});
    p.setDefaultTimeout(5000);
    const errors=[],url='https://dayrill.test/';
    p.on('pageerror',e=>errors.push(e.message));
    let source;
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:source}));
    async function show(body){
      source=body;await p.goto(url);await p.waitForSelector('.lane');
      await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    }
    await creation(p,show);
    await movement(p,show);
    await changes(p,show);
    await readOnly(p);
    await sharing(p,show);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过跨项目箭头创建、改期、工期外提醒、缩放、项目变动、删除撤销、重开导入、只读与跨页导出检查');
  }finally{await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});

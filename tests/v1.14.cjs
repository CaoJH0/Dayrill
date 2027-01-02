// node tests/v1.14.cjs [chrome|msedge]。用虚构排期检查单层分支的完整编辑过程。
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const record=text=>text.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const raw=record(html),start=Date.UTC(2027,2,1)/86400000;
const day=d=>start+d-1;
const iso=d=>new Date(day(d)*86400000).toISOString().slice(0,10);
const projects=[{id:'p1',name:'剧场'},{id:'p2',name:'展厅'}];
const stage={id:'stage',p:'p1',title:'舞台搭建',status:'进行中',a:day(1),b:day(14)};
const lights={...stage,id:'lights',title:'灯光安装',parent:'stage',a:day(5),b:day(8),note:'核对灯位'};
const sound={...lights,id:'sound',title:'音响调试',a:day(6),b:day(10),follow:false};
const at=d=>({a:day(d),b:day(d)});
const lamp={id:'lamp',p:'p1',title:'试灯',parent:'stage',status:'已完成',...at(7),critical:true};
const fixed={...lamp,id:'fixed',title:'送货',follow:false,...at(1)};
const soundCheck={...lamp,id:'test',title:'试音',follow:false,...at(6)};
const direct={...lamp,id:'direct',title:'进场',...at(2)};
const group=[lamp,stage,lights,sound,fixed,soundCheck,direct]; // 特意让子任务排在主任务之前。
const period=id=>'.period[data-key="'+id+'"]';
const open=(p,id)=>p.press(period(id),'Enter');
const act=(p,id)=>p.click('#pop [data-act="'+id+'"]:visible');
const undo=p=>p.keyboard.press('Control+z');
const redo=p=>p.keyboard.press('Control+Shift+z');
const submit=p=>p.keyboard.press('Control+Enter');
const shift=(o,n)=>({...o,a:o.a+n,b:o.b+n});
const moveGroup=(items,ids,n)=>items.map(o=>ids.includes(o.id)?shift(o,n):o);
async function edit(p,id,a,b){
  await open(p,id);await p.fill('#from',iso(a));await p.fill('#to',iso(b));
}
async function download(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.click('#download')]);
  const text=fs.readFileSync(await d.path(),'utf8');await d.delete();
  return text;
}
const snapshot=async p=>JSON.parse(record(await download(p))).plan.items;

async function creation(p,load){
  for(const shiftKey of [true,false]){
    await load([stage]);
    const r=await p.locator(period('stage')).evaluate(el=>el.getBoundingClientRect().toJSON());
    const x=r.x+8,y=r.y+r.height*4.5/14;
    await p.mouse.move(x,y);
    if(shiftKey){
      await p.keyboard.down('Shift');await p.mouse.click(x,y);await p.keyboard.up('Shift');
    }else await p.click('#quickNode');
    assert.equal(await p.getAttribute('#pop','aria-label'),'新建子任务');
    assert.equal(await p.locator('#pop :is([data-act=task],[data-act=node])').count(),0);
    assert.equal(await p.inputValue('#association'),'stage');
    assert.equal(await p.inputValue('#from'),iso(5));
    assert.ok(await p.isChecked('#follow')&&await p.isVisible('#critical'));
    await p.fill('#title','灯光安装');await p.fill('#to',iso(8));
    assert.ok(await p.isHidden('#critical'));await submit(p);
    const added=await snapshot(p),child=added[1];
    assert.deepEqual(added,[stage,{...lights,id:child.id,follow:true,note:'',status:'未开始'}]);
    await undo(p);assert.deepEqual(await snapshot(p),[stage]);await redo(p);
    const line=p.locator(period(child.id));
    await line.hover();assert.ok(await p.isHidden('#quickNode'));
    await line.click({modifiers:['Shift']});
    assert.equal(await p.getAttribute('#pop','aria-label'),'编辑子任务');
    assert.ok(await p.isHidden('#linked')&&await p.isHidden('[data-act=subtask]'));
    await p.keyboard.press('Escape');assert.deepEqual(await snapshot(p),added);
    await open(p,'stage');await act(p,'subtask');
    assert.equal(await p.inputValue('#association'),'stage');
    assert.equal(await p.inputValue('#owner'),'p1');
    assert.equal(await p.inputValue('#to'),'');
    assert.equal(await p.locator('#association option[value="'+child.id+'"]').count(),0);
    await p.fill('#title','新子任务');await submit(p);
    const created=(await snapshot(p))[2];assert.equal(created.a,created.b);assert.equal(created.parent,'stage');
  }
  // 主任务已有子任务时不能再归属于其他任务。无子任务的安排可修改归属。
  const {parent,...solo}=lights;
  const other={...stage,p:'p2',id:'other'};
  await load([stage,solo,lamp,other]);
  await open(p,'stage');assert.ok(await p.isHidden('#association'));await p.keyboard.press('Escape');
  await open(p,'lights');await p.selectOption('#association','stage');await p.uncheck('#follow');await submit(p);
  assert.deepEqual(await snapshot(p),[stage,{...lights,follow:false},lamp,other]);
  await open(p,'lights');await p.selectOption('#association','');await submit(p);
  await edit(p,'stage',3,16);await submit(p);
  assert.deepEqual(await snapshot(p),[shift(stage,2),solo,shift(lamp,2),other]);
  await open(p,'stage');await act(p,'subtask');await p.keyboard.press('Escape');
  await undo(p);assert.deepEqual(await snapshot(p),[stage,solo,lamp,other]);
}

async function movement(p,load){
  await load(group);
  const moved=moveGroup(group,['stage','lights','lamp','direct'],2);
  await edit(p,'stage',3,16);
  assert.match(await p.innerText('#moveImpact'),/随任务移动 3.*日期固定 3/s);
  assert.equal(await p.locator('#linked [data-open]').count(),group.length-1);
  assert.match(await p.innerText('#linked [data-open=lights]'),/03\/05–03\/08 → 03\/07–03\/10/);
  assert.match(await p.innerText('#linked [data-open=fixed]'),/工期外/);
  assert.doesNotMatch(await p.innerText('#linked [data-open=test]'),/→/);
  await submit(p);assert.deepEqual(await snapshot(p),moved);
  await undo(p);assert.deepEqual(await snapshot(p),group);
  await redo(p);assert.deepEqual(await snapshot(p),moved);await undo(p);
  await edit(p,'stage',1,7);assert.match(await p.innerText('#moveImpact'),/新增工期外 2/);
  await submit(p);assert.deepEqual(await snapshot(p),group.map(o=>o===stage?{...stage,b:day(7)}:o));
  assert.equal(await p.locator('.tag.child .late').count(),2);await undo(p);
  // 直接拖动线身。主任务移动带动整组，单独移动子任务时不影响姐妹任务。
  const laneStep=await p.locator(period('stage')).evaluate(el=>el.getBoundingClientRect().height/14);
  const startY=(await p.locator(period('stage')).boundingBox()).y;
  for(const id of ['stage','lights']){
    const r=await p.locator(period(id)).evaluate(el=>el.getBoundingClientRect().toJSON());
    const x=r.x+8,y=startY+laneStep*(id==='stage'?3.5:5.5);
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,y+laneStep*2,{steps:5});
    await p.mouse.up();
    assert.deepEqual(await snapshot(p),id==='stage'?moved:moveGroup(group,['lights'],2));
    await undo(p);
  }
  const grip=await p.locator(period('lights')+' .grip[data-edge=b]').boundingBox();
  const x=grip.x+grip.width/2,y=grip.y+grip.height/2;
  await p.mouse.move(x,y);await p.mouse.down();
  await p.mouse.move(x,y-laneStep,{steps:4});await p.mouse.up();
  assert.deepEqual(await snapshot(p),group.map(o=>o===lights?{...lights,b:day(7)}:o));await undo(p);
  await open(p,'stage');await p.selectOption('#owner','p2');await submit(p);
  assert.deepEqual(await snapshot(p),group.map(o=>({...o,p:'p2'})));
  await undo(p);await open(p,'lights');await p.selectOption('#owner','p2');await submit(p);
  const transferred=await snapshot(p);
  assert.equal(transferred[2].parent,undefined);assert.equal(transferred[2].p,'p2');
  assert.deepEqual(transferred[0],lamp);assert.ok(!('follow' in transferred[2]));
  // 只要子任务中的一个结束日越界，整次改期都不生效。
  await load([stage,{...lights,b:Date.UTC(9999,11,31)/86400000}]);
  await edit(p,'stage',2,15);await submit(p);
  assert.match(await p.innerText('#edit .error'),/灯光安装.*范围/);
  await p.keyboard.press('Escape');assert.ok(await p.isDisabled('#undo'));
}

async function duplicateAndDelete(p,load){
  await load(group);
  await edit(p,'stage',3,16);await act(p,'duplicate');
  const result=await snapshot(p),copy=result.slice(group.length);
  assert.deepEqual(result.slice(0,group.length),group);
  assert.equal(copy.length,group.length);
  assert.equal(new Set(result.map(o=>o.id)).size,result.length);
  for(const o of group.filter(o=>o.parent)){
    const copied=copy.find(c=>c.title===o.title);
    assert.deepEqual(copied,{...shift(o,o.follow===false?0:2),parent:copy[0].id,id:copied.id});
  }
  await undo(p);assert.deepEqual(await snapshot(p),group);
  await p.press(period('lights'),'Control+d');
  const single=(await snapshot(p)).slice(group.length);
  assert.deepEqual(single,[{...lights,id:single[0].id,title:lights.title+' · 副本'}]);
  await undo(p);
  for(const [id,choice] of [['stage','keep'],['stage','remove'],['lights','remove']]){
    await open(p,id);await act(p,'delete');await act(p,choice);
    const items=await snapshot(p);
    if(choice==='keep'){
      assert.deepEqual(items,group.filter(o=>o!==stage).map(({parent,follow,...rest})=>rest));
    }else assert.deepEqual(items,id==='stage'?[]:group.filter(o=>o!==lights));
    await undo(p);assert.deepEqual(await snapshot(p),group);
    await redo(p);assert.deepEqual(await snapshot(p),items);await undo(p);
  }
}

async function branchGeometry(p,load){
  // 多日子任务与单日子任务共享主线，日期冲突时才让出位置。
  const left=id=>p.locator(period(id)).evaluate(el=>parseFloat(el.style.left));
  const spacing=async id=>(await left(id))-(await left('stage'));
  const point=id=>p.locator('.point[data-key="'+id+'"]');
  await load([stage,lights,sound]);
  const original=await p.locator(period('lights')).boundingBox();
  assert.equal(await spacing('lights'),0);
  assert.ok(await spacing('sound')>=14);
  const latePin={...direct,id:'latePin',...at(14),critical:false};
  await load([stage,lights,lamp,sound,direct,latePin]);
  const shifted=await p.locator(period('lights')).boundingBox();
  assert.ok(shifted.x>original.x);assert.equal(shifted.y,original.y);assert.equal(shifted.height,original.height);
  // 不同日期且间距充足的单日子任务不能被合并。
  assert.equal(await p.locator('.point').count(),3);
  const marker=await point('lamp').boundingBox(),later=await point('latePin').boundingBox();
  const mainBox=await p.locator(period('stage')).boundingBox(),step=mainBox.height/14;
  assert.ok(Math.abs(marker.y+marker.height/2-mainBox.y-6.5*step)<.1);
  assert.ok(Math.abs(later.y+later.height/2-mainBox.y-13.5*step)<.1);
  assert.ok(Math.abs(original.y+5-mainBox.y-4.5*step)<.1);
  assert.ok(Math.abs(original.height-(step*3+10))<.1);
  const style=(el,part)=>el.evaluate((e,pseudo)=>{
    const s=getComputedStyle(e,pseudo);
    return [s.width,s.borderTopWidth,s.borderTopColor,s.backgroundColor];
  },part);
  const ring=await style(point('latePin'),'::after');
  assert.deepEqual(await style(p.locator(period('lights')),'::before'),ring);
  assert.equal(ring[1],'2px');assert.equal(ring[3],'rgb(255, 255, 255)');
  await p.mouse.click(shifted.x+8,mainBox.y+5.5*step);
  assert.equal(await p.inputValue('#title'),lights.title);
  await p.keyboard.press('Escape');
  await p.click('.tag[data-key=stage]');
  assert.equal(await p.inputValue('#title'),stage.title);
  await p.keyboard.press('Escape');
  const sameDay={...direct,...at(5)};
  await load([stage,lights,lamp,sameDay,{...fixed,...at(5)},sound]);
  assert.ok(await spacing('lights')>=14);
  const merged=p.locator('.point.group');
  assert.equal(await merged.innerText(),'2');
  for(const o of [fixed,sameDay]){
    await merged.click();await p.click('#pop [data-open="'+o.id+'"]');
    assert.equal(await p.inputValue('#association'),o.parent);
    await p.keyboard.press('Escape');
  }
  // 共用起止日时，第一项留在主线上，另一项错开，各自的手柄都能选中。
  const both={...sound,a:lights.a,b:lights.b};
  await load([stage,lights,both]);
  assert.deepEqual(await p.locator(period('lights')).evaluate(el=>{
    const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    return [[x,y],[x+15,y],[x,r.top-8]].map(([cx,cy])=>document.elementFromPoint(cx,cy)?.closest('.period')?.dataset.key);
  }),['lights','sound','stage']);
  for(const id of ['lights','sound']){
    const grips=p.locator(period(id)+' .grip');
    assert.equal(await grips.count(),2);
    for(const grip of await grips.all())assert.ok(await grip.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
    }));
  }
  const inner=p.locator(period('lights'));
  const end=await inner.locator('.grip[data-edge=b]').boundingBox();
  const dayHeight=(await p.locator(period('stage')).boundingBox()).height/14;
  const x=end.x+end.width/2,y=end.y+end.height/2;
  await p.mouse.move(x,y);await p.mouse.down();
  await p.mouse.move(x,y-dayHeight,{steps:4});await p.mouse.up();
  assert.deepEqual(await snapshot(p),[stage,{...lights,b:day(7)},both]);
}

// ResizeObserver 会在下一帧重建图列，等重绘后再量取当前元素。
const afterLayout=p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));

async function displayAndImport(p,load,show){
  const oneDay={...sound,id:'short',title:'彩排',a:day(13),b:day(13)};
  const february={...lights,id:'early',title:'跨月布展',note:'',a:day(0),b:day(2)};
  const items=[{...stage,status:'已完成',a:day(0)},...group.filter(o=>o!==stage),oneDay,february];
  await load(items);
  const htmlCopy=await download(p);await show(htmlCopy);
  assert.deepEqual(await snapshot(p),items);
  for(const width of [320,1380]){
    await p.setViewportSize({width,height:760});
    await afterLayout(p);
    const rings=await p.locator('.period.branch').evaluateAll(buttons=>buttons.map(b=>({
      x:b.style.left,h:parseFloat(b.style.height),id:b.dataset.key,w:getComputedStyle(b,'::before').width
    })));
    assert.equal(rings.length,3);
    assert.notEqual(rings.find(c=>c.id==='lights').x,rings.find(c=>c.id==='sound').x);
    assert.ok(await p.isVisible('.point.in[data-key=short]'));
    assert.ok(rings.every(c=>c.w==='10px'&&c.h>0));
  }
  const earlyHeight=()=>p.locator(period('early')).evaluate(el=>el.getBoundingClientRect().height);
  const range=await earlyHeight();
  assert.ok(range>0);
  await p.click('#less');
  assert.notEqual(await earlyHeight(),range);
  assert.deepEqual(await snapshot(p),items);
  const ring=p.locator(period('lights'));
  const outline=()=>ring.evaluate(el=>getComputedStyle(el,'::before').borderTopColor);
  const color=await outline();
  await p.click('#filter');await act(p,'doing');
  assert.ok(await p.isHidden(period('stage'))&&await ring.isVisible());
  assert.equal(await outline(),color);
  assert.ok((await ring.boundingBox()).width>0);
  await p.keyboard.press('Control+k');await p.fill('#searchInput','核对灯位');
  assert.match(await p.innerText('#searchResults'),/子任务.*舞台搭建/s);
  await p.keyboard.press('Enter');await p.waitForSelector('.located[data-key=lights]');
  await show(html);await p.click('#importPlan');
  await p.setInputFiles('#importFile',{name:'艺术节.html',mimeType:'text/html',buffer:Buffer.from(htmlCopy)});
  await p.waitForSelector('#importPreview');await p.locator('#importProjects summary').first().click();
  await p.waitForSelector('#importProjects article');assert.match(await p.innerText('#importProjects'),/子任务.*所属主任务.*舞台搭建/s);
  await p.click('#importApply');assert.deepEqual(await snapshot(p),items);
  await undo(p);assert.deepEqual(await snapshot(p),[]);await redo(p);
  assert.deepEqual(await snapshot(p),items);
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
      await afterLayout(p);
    }
    async function load(items){
      const data=JSON.parse(raw);
      data.plan={projects,items,view:{start:start-1,span:20,months:0}};
      await show(html.replace(raw,()=>JSON.stringify(data)));
    }
    await creation(p,load);
    await movement(p,load);
    await duplicateAndDelete(p,load);
    await branchGeometry(p,load);
    await displayAndImport(p,load,show);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过子任务创建与解除、整组改期、固定日期、跨项目移动、复制删除、撤销重做、筛选、查找、重开与重新导入检查');
  }finally{await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});

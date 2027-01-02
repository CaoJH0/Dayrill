// node tests/v1.6.cjs [chrome|msedge]。虚构排期，离线检查 80 步历史和分段定位。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
const raw = html.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const start = Date.UTC(2027,2,1)/86400000;
const iso = day=>new Date(day*86400000).toISOString().slice(0,10);
const at = a=>({a,b:a});
const task = (id,p,offset)=>({id,p,title:'舞台 '+id,status:'进行中',a:start+offset,b:start+offset+3,note:'原备注'});
const open = (p,id)=>p.press('.period[data-key="'+id+'"]','Enter');
async function move(p,id,day,project){
  await open(p,id);
  if(project)await p.selectOption('#owner',project);
  await p.fill('#from',iso(day));
  await p.fill('#to',iso(day+3));
  await p.keyboard.press('Control+Enter');
}
async function remove(p,id){
  await open(p,id);
  await p.press('[data-act=delete]','Enter');
  await p.press('[data-act=remove]','Enter');
}

// 从「下载副本」生成的本地 Blob 读取快照，每一步都检查完整数据，无须落盘。
const snapshot = p=>p.evaluate(async()=>{
  let url;
  function capture(e){
    if(e.target.matches('a[download]')){e.preventDefault();url=e.target.href}
  }
  document.addEventListener('click',capture);
  document.getElementById('download').click();
  document.removeEventListener('click',capture);
  const text=await (await fetch(url)).text();
  URL.revokeObjectURL(url);
  return {
    plan:JSON.parse(text.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1]).plan,
    dirty:document.getElementById('storage').textContent.includes('未保存'),
    guarded:!window.dispatchEvent(new Event('beforeunload',{cancelable:true})),
    undo:!document.getElementById('undo').disabled,
    redo:!document.getElementById('redo').disabled
  };
});

async function importHistory(p,load){
  const stage=task('stage','p1',0);
  const pin={id:'test',p:'p1',title:'试灯',...at(start+1),status:'未开始',parent:'stage',follow:false,critical:true};
  const plan={projects:[{id:'p1',name:'舞台'},{id:'p2',name:'音响'}],items:[stage,pin],view:{start,span:14,months:0}};
  const source=html.replace(raw,()=>JSON.stringify({...JSON.parse(raw),plan}));
  const preview=async()=>{
    await p.click('#importPlan');
    await p.setInputFiles('#importFile',{name:'排练.html',mimeType:'text/html',buffer:Buffer.from(source)});
    await p.waitForSelector('#importPreview');
  };
  const protectedPlan=async()=>{
    const before=await snapshot(p);
    await preview();assert.ok(await p.isHidden('#importApply')&&await p.isDisabled('#importApply'));
    await p.keyboard.press('Escape');assert.deepEqual(await snapshot(p),before);
  };
  // 同样的默认列，已有内容即使被隐藏、被筛掉或不在当前月份也不能被覆盖。
  await load([stage]);await p.click('#filter');await p.click('[data-act=critical]');
  assert.ok(await p.isHidden('.period'));await protectedPlan();
  await p.click('#clearFilter');await p.click('#projectView');await p.uncheck('.projectRow[data-p=p1] input');
  await p.click('[data-act=done]');await protectedPlan();
  await p.click('#restoreProjects');await p.click('#next');await protectedPlan();
  await load([]);
  await p.locator('.name').first().dblclick();await p.fill('.editname','自定义项目');await p.press('.editname','Enter');
  await protectedPlan();await p.click('#undo');
  await p.locator('.name').first().press('Alt+ArrowRight');await protectedPlan();await p.click('#undo');

  // 模板上已有筛选和项目显示设置。导入后显示完整的来源排期，撤销恢复原视图。
  await p.click('#projectView');await p.uncheck('.projectRow[data-p=p1] input');
  await p.click('.projectRow[data-p=p2] .fold-toggle');await p.click('[data-act=done]');
  await p.click('#filter');await p.click('[data-act=week]');
  const before=await snapshot(p),range=await p.getAttribute('#range','title');
  await preview();await p.keyboard.press('Escape');assert.deepEqual(await snapshot(p),before);
  await preview();await p.click('#importApply');
  const after=await snapshot(p);
  assert.deepEqual(after,{plan,dirty:true,guarded:true,undo:true,redo:false});
  assert.ok(await p.isHidden('#clearFilter')&&await p.isHidden('#restoreProjects'));
  assert.ok(await p.isVisible('.point[data-key=test]'));
  await p.keyboard.press('Control+z');
  assert.deepEqual(await snapshot(p),{...before,redo:true});
  assert.equal(await p.getAttribute('#range','title'),range);
  assert.ok(await p.isVisible('#clearFilter')&&await p.isVisible('.colhead.folded[data-p=p2]'));
  assert.equal(await p.locator('.colhead[data-p=p1]').count(),0);
  await p.keyboard.press('Control+Shift+z');
  assert.deepEqual(await snapshot(p),after);
  await p.press('.point[data-key=test]','Enter');await p.fill('#title','联调');await p.press('#title','Enter');
  await p.click('#undo');assert.deepEqual((await snapshot(p)).plan,plan);
  await p.click('#undo');assert.deepEqual(await snapshot(p),{...before,redo:true});
}

async function quickSubtasks(p,load){
  const stage={...task('stage','p1',0),title:'舞台搭建',b:start+13};
  const other={...stage,id:'light',title:'灯光安装',a:start+4,b:start+9};
  for(const shift of [true,false]){
    const plan=await load([stage,other]);
    const initial=await snapshot(p);
    const box=await p.locator('.period[data-key=stage]').boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height*7.5/14;
    async function add(){
      await p.mouse.move(x,y);
      if(shift){
        await p.keyboard.down('Shift');await p.mouse.click(x,y);await p.keyboard.up('Shift');
      }else await p.click('#quickNode');
      assert.equal(await p.getAttribute('#pop','aria-label'),'新建子任务');
      assert.equal(await p.inputValue('#from'),'2027-03-08');
      assert.equal(await p.inputValue('#to'),'');
      assert.equal(await p.inputValue('#owner'),'p1');
      assert.equal(await p.inputValue('#association'),'stage');
      assert.ok(await p.isVisible('#title:focus')&&await p.isChecked('#follow'));
    }
    await add();await p.keyboard.press('Escape');
    assert.deepEqual(await snapshot(p),initial);
    await p.mouse.move(0,0);
    await add();await p.fill('#title','试灯');await p.keyboard.press('Enter');
    const result=await snapshot(p),last=result.plan.items.at(-1);
    assert.deepEqual(result.plan.items,[...plan.items,{id:last.id,title:'试灯',...at(start+7),p:'p1',parent:stage.id,follow:true,status:'未开始',note:''}]);
    await p.keyboard.press('Control+z');assert.deepEqual(await snapshot(p),{...initial,redo:true});
    await p.keyboard.press('Control+Shift+z');assert.deepEqual(await snapshot(p),result);
  }
}

async function preview(p,load){
  const stage={id:'stage',p:'p1',title:'搭台',status:'进行中',a:start,b:start+4};
  const lamp={id:'lamp',p:'p1',title:'彩排',status:'已完成',...at(start+2),parent:'stage',critical:false};
  const key={...lamp,id:'key',title:'交付钥匙',...at(start+1),follow:false,status:'未开始'};
  const plan=await load([stage,lamp,key]);
  const initial=await snapshot(p);
  const press=k=>p.keyboard.press(k),submit=()=>press('Control+Enter');
  // 只是临时切换所属任务，回到原任务后仍应保留子任务的固定日期。
  await p.press('.point[data-key=key]','Enter');
  await p.selectOption('#association','');await p.selectOption('#association','stage');
  assert.equal(await p.isChecked('#follow'),false);
  await submit();assert.deepEqual(await snapshot(p),initial);
  // 可选的备注、跟随设置和显式 false 应保持原样，查看后仍可重做。
  await open(p,'stage');await p.fill('#title','搭台准备');await submit();
  assert.deepEqual((await snapshot(p)).plan.items,[{...stage,title:'搭台准备'},lamp,key]);
  await press('Control+z');
  const reverted={...initial,redo:true};
  await p.press('.point[data-key=lamp]','Enter');
  await p.selectOption('#progress','进行中');await p.selectOption('#progress','已完成');await submit();
  await open(p,'stage');await submit();
  assert.deepEqual(await snapshot(p),reverted);
  await press('Control+Shift+z');assert.equal((await snapshot(p)).plan.items[0].title,'搭台准备');
  await press('Control+z');

  await p.click('#filter');await p.click('#filterOptions [data-act=unfinished]');
  const linked=id=>p.innerText('#linked [data-open="'+id+'"]');
  async function shift(){
    await open(p,'stage');await p.fill('#from',iso(start+3));await p.fill('#to',iso(start+7));
    assert.match(await linked('lamp'),/03\/03\s*→\s*03\/06/);
    assert.match(await linked('key'),/03\/02/);
    const impact=await p.innerText('#moveImpact');
    for(const label of [/随任务移动\s*1/,/日期固定\s*1/,/已筛掉\s*1/,/新增工期外\s*1/])assert.match(impact,label);
  }
  await shift();await press('Escape');assert.deepEqual(await snapshot(p),reverted);
  await shift();await submit();
  const shifted=[{...stage,a:start+3,b:start+7},{...lamp,...at(start+5)},key];
  assert.deepEqual((await snapshot(p)).plan.items,shifted);
  await press('Control+z');assert.deepEqual(await snapshot(p),reverted);
  await press('Control+Shift+z');assert.deepEqual((await snapshot(p)).plan.items,shifted);
  await press('Control+z');
  // 整体移动再修改工期，卡片必须撤回旧预览，提交也不再移动跟随项。
  await shift();await p.fill('#to',iso(start+8));
  assert.doesNotMatch(await linked('lamp'),/03\/06/);
  const resized=await p.innerText('#moveImpact');
  assert.match(resized,/子任务日期不变/);assert.match(resized,/新增工期外\s*2/);
  await submit();
  assert.deepEqual((await snapshot(p)).plan,{...plan,items:[{...stage,a:start+3,b:start+8},lamp,key]});

  await load([stage,{...lamp,...at(Date.UTC(9999,11,31)/86400000)}]);
  const before=await snapshot(p);
  await open(p,'stage');await p.fill('#from',iso(start+1));await p.fill('#to',iso(start+5));await submit();
  assert.ok(await p.isVisible('#edit'));
  assert.match(await p.innerText('#edit .error'),/彩排/);
  await press('Escape');assert.deepEqual(await snapshot(p),before);

  // 「未来七天」按预计日期统计。今天起第七天的子任务再移一天会被筛掉。
  await p.clock.setFixedTime(new Date(await p.evaluate(()=>new Date(2027,2,1,12).getTime())));
  await load([{...stage,b:start+6},{...lamp,...at(start+6)}]);
  await p.click('#filter');await p.click('#filterOptions [data-act=week]');
  for(const offset of [1,0]){
    await open(p,'stage');
    await p.fill('#from',iso(start+offset));await p.fill('#to',iso(start+6+offset));
    assert.equal((await p.innerText('#moveImpact')).includes('已筛掉 1'),!!offset);
    await submit();
    assert.equal(await p.locator('.point[data-key=lamp]').count(),1-offset);
  }
}

async function history(p,load){
  const node={id:'lamp',p:'p1',title:'试灯',status:'未开始',...at(start+3),parent:'stage',follow:true,note:'跟随任务'};
  const fixed={...node,id:'key',title:'领钥匙',...at(start),follow:false,critical:true,note:'日期固定'};
  const expected=await load([task('stage','p1',2),node,fixed,task('backup','p1',10)]);
  const plans=[];
  async function check(state){
    const step=plans.length;
    state??=await snapshot(p);
    assert.deepEqual(state,{plan:expected,dirty:step>0,guarded:step>0,undo:step>0,redo:false},'编辑后第 '+step+' 步');
    plans.push(state.plan);
  }
  await check();
  let previous='backup';
  for(let i=0;i<20;i++){
    // 每轮平移原任务、复制任务及两个子任务、调整列顺序，再删掉上一轮的副本。
    const [stage,lamp,key]=expected.items;
    stage.a++;stage.b++;lamp.a++;lamp.b++;
    // 换项目时两个子任务都应转移，固定项的日期仍然不变。
    if(i%5===0)stage.p=lamp.p=key.p=stage.p==='p1'?'p3':'p1';
    await move(p,stage.id,stage.a,stage.p);await check();
    await p.press('.period[data-key=stage]','Control+d');
    const copy=await snapshot(p);
    const items=copy.plan.items;
    assert.equal(new Set(items.map(o=>o.id)).size,items.length);
    const [next,n,f]=items.slice(-3);
    assert.match(next.title,/^舞台 stage · 副本/);
    expected.items.push({...stage,id:next.id,title:next.title},{...lamp,id:n.id,parent:next.id},{...key,id:f.id,parent:next.id});
    await check(copy);
    await p.press('.colhead[data-p=p2] .name',i%2?'Alt+ArrowLeft':'Alt+ArrowRight');
    const cols=expected.projects;
    [cols[1],cols[2]]=[cols[2],cols[1]];
    await check();
    await remove(p,previous);
    expected.items=expected.items.filter(o=>o.id!==previous&&o.parent!==previous);
    previous=next.id;
    await check();
  }
  assert.equal(plans.length,81);
  // 原样提交不应挤掉第一个可撤销的操作。
  await open(p,'stage');await p.keyboard.press('Control+Enter');
  for(const undo of [true,false]){
    for(let n=1;n<=80;n++){
      await p.keyboard.press(undo?'Control+z':'Control+Shift+z');
      const i=undo?80-n:n;
      assert.deepEqual(await snapshot(p),{plan:plans[i],dirty:i>0,guarded:i>0,undo:i>0,redo:i<80},
        (undo?'撤销':'重做')+'第 '+n+' 次');
    }
  }
  // 第 81 次实际编辑应只淘汰最早的一步。
  await open(p,'stage');await p.fill('#note','第 81 次编辑');await p.keyboard.press('Control+Enter');
  const final=await snapshot(p);
  assert.equal(final.plan.items[0].note,'第 81 次编辑');
  for(let i=0;i<80;i++)await p.keyboard.press('Control+z');
  assert.deepEqual(await snapshot(p),{plan:plans[1],dirty:true,guarded:true,undo:false,redo:true});
  for(let i=0;i<80;i++)await p.keyboard.press('Control+Shift+z');
  assert.deepEqual(await snapshot(p),final);
}

async function segments(p,load){
  await p.setViewportSize({width:430,height:760});
  await load([task('first','p1',0),task('middle','p5',800),task('last','p2',2300)]);
  await p.click('#span');await p.click('[data-act=fit]');await p.click('#segmentNext');
  const position=()=>p.evaluate(()=>({
    index:document.getElementById('segmentPicker')?.value,
    dates:document.getElementById('range').title,
    left:document.getElementById('scroller').scrollLeft
  }));
  async function visible(id,index,count){
    assert.equal((await position()).index,String(index));
    assert.equal(await p.locator('#segmentPicker option').count(),count);
    // 分段导航改变高度时，时间轴会重建标签。在同一帧读取标签和可视范围。
    const inBounds=await p.evaluate(id=>{
      const tag=document.querySelector('.tag[data-key="'+id+'"]')?.getBoundingClientRect();
      const ruler=document.getElementById('ruler').getBoundingClientRect();
      const box=document.getElementById('scroller').getBoundingClientRect();
      return !!tag&&tag.width>0&&tag.height>0&&tag.left>=ruler.right-1&&tag.right<=box.right+1;
    },id);
    assert.ok(inBounds,id+' 应在可视范围');
  }
  await visible('middle',2,3);
  const second=await position();
  assert.ok(second.left>0);
  for(const [selector,value] of [['#note','新增备注'],['#title','第二场搭建'],['#progress','已完成']]){
    await open(p,'middle');
    if(selector==='#progress')await p.selectOption(selector,value);
    else await p.fill(selector,value);
    await p.keyboard.press('Control+Enter');
    assert.deepEqual(await position(),second,selector);
  }
  await p.press('.colhead[data-p=p5] .name','Enter');
  await p.fill('.editname','巡演');await p.keyboard.press('Enter');
  assert.deepEqual(await position(),second);
  await p.keyboard.press('Control+z');assert.deepEqual(await position(),second);
  await p.keyboard.press('Control+Shift+z');assert.deepEqual(await position(),second);
  const {plan}=await snapshot(p);
  assert.equal(plan.projects[4].name,'巡演');
  assert.deepEqual(plan.items[1],{...task('middle','p5',800),title:'第二场搭建',status:'已完成',note:'新增备注'});

  // 原第一段更近。删空第二段后不能按旧段号跳到原第三段。
  await remove(p,'middle');await visible('first',1,2);
  await p.keyboard.press('Control+z');await visible('middle',2,3);
  // 并入现有分段时，应定位第五列刚改期的任务，即使第二列也有任务。
  await move(p,'middle',start+2301);await visible('middle',2,2);
  await p.keyboard.press('Control+z');await visible('middle',2,3);
  await move(p,'middle',start+2900);await visible('middle',3,3);
  assert.equal((await snapshot(p)).plan.items[1].a,start+2900);
  await p.keyboard.press('Control+z');await visible('middle',2,3);
  assert.deepEqual((await snapshot(p)).plan,plan);
  await p.keyboard.press('Control+Shift+z');await visible('middle',3,3);

  // 删至仅一段时应收起导航。撤销后回到刚删除的条目所在段。
  await remove(p,'middle');await visible('last',2,2);
  await remove(p,'last');
  assert.ok(await p.isHidden('#segments'));
  assert.ok(await p.isVisible('.tag[data-key=first]'));
  await p.keyboard.press('Control+z');await visible('last',2,2);
  await p.keyboard.press('Control+z');await visible('middle',3,3);
}

async function test(channel){
  const browser=await chromium.launch({channel,headless:true});
  try{
    const p=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
    p.setDefaultTimeout(5000);
    const errors=[],url='https://dayrill.test/';
    p.on('pageerror',e=>errors.push(e.message));
    let source;
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:source}));
    async function load(items){
      const data=JSON.parse(raw);
      data.plan.items=items;
      data.plan.view={start,span:30,months:0};
      source=html.replace(raw,()=>JSON.stringify(data));
      await p.goto(url);
      await p.waitForSelector('.lane');
      return data.plan;
    }
    await importHistory(p,load);
    await quickSubtasks(p,load);
    await preview(p,load);
    await history(p,load);
    await segments(p,load);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过导入保护与视图恢复、快捷添加子任务、可选字段保留、改期预览、80 步历史上限、完整撤销重做、保存状态、分段保持与重新定位检查');
  }finally{await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});

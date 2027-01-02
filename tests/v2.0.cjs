// node tests/v2.0.cjs [chrome|msedge]。虚构排期，日期固定为 2027 年 3 月。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
const record = text=>JSON.parse(text.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1]);
const template = record(html),start = Date.UTC(2027,2,1)/86400000;
const day = d=>start+d-1,iso = d=>new Date(day(d)*86400000).toISOString().slice(0,10);
const dates = (a,b=a)=>({a:day(a),b:day(b)});
const solo = {id:'solo',p:'p1',title:'复核',status:'进行中',note:'步骤一\n步骤二',...dates(8)};
const host = {...solo,id:'host',title:'布展',...dates(4,14)};
const child = {...solo,id:'child',title:'试灯',parent:'host',follow:true};
const fixed = {...child,id:'fixed',title:'交接',follow:false,...dates(12)};
const other = {...solo,id:'other',title:'验收',p:'p2',...dates(9,12)};
const arrow = {id:'wire',from:'solo',day:day(10),to:'other'};
const projects = template.plan.projects.slice(0,2);
const plan = (items,arrows=[],view={start,span:18,months:0})=>({projects,items,arrows,view});
const file = plan=>html.replace(JSON.stringify(template),()=>JSON.stringify({...template,plan}));
assert.equal(template.format,'VerticalGantt/2');
assert.equal(template.plan.projects.length,5);
assert.deepEqual(template.plan.items,[]);
assert.deepEqual(template.plan.arrows??[],[]);

async function test(channel){
  const browser=await chromium.launch({channel,headless:true});
  try{
    const p=await browser.newPage({offline:true,timezoneId:'UTC',viewport:{width:1440,height:900}});
    p.setDefaultTimeout(6000);
    const errors=[],url='https://dayrill.test/';
    p.on('pageerror',e=>errors.push(e.message));
    let source,span;
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:source}));
    const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    async function show(data,today=1){
      source=typeof data==='string'?data:file(data);
      span=record(source).plan.view.span;
      await p.clock.setFixedTime(new Date(day(today)*86400000));
      await p.goto(url);await p.waitForSelector('.lane');await settle();
    }
    async function download(){
      const [d]=await Promise.all([p.waitForEvent('download'),p.click('#download')]);
      const text=fs.readFileSync(await d.path(),'utf8');
      await d.delete();
      assert.equal(record(text).format,'VerticalGantt/2');
      return text;
    }
    const check=async expected=>{
      const {items,arrows=[]}=record(await download()).plan;
      assert.deepEqual({items,arrows},{items:expected.items,arrows:expected.arrows});
    };
    const press=key=>p.keyboard.press(key);
    const submit=()=>press('Control+Enter'),undo=()=>press('Control+z'),redo=()=>press('Control+Shift+z');
    const shape=id=>p.locator('.hit[data-key="'+id+'"]:not(.tag)');
    const open=id=>shape(id).press('Enter');
    const matches=async(id,selector)=>assert.ok(await shape(id).evaluate((e,s)=>e.matches(s),selector),id+' '+selector);
    async function drag(id,edge,delta,cancel=false){
      const target=shape(id);
      await target.hover();
      const handle=edge?target.locator('.grip[data-edge='+edge+']'):target;
      const r=await handle.boundingBox();
      assert.ok(r,id+' '+edge+' 的拖动区域应可见');
      const x=r.x+r.width/2,y=r.y+r.height/2;
      await p.mouse.move(x,y);
      assert.ok(await handle.evaluate(el=>{
        const b=el.getBoundingClientRect();
        return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===el;
      }),id+' '+edge+' 的拖动区域被遮挡');
      const step=await p.locator('#plot').evaluate((el,n)=>(el.clientHeight-24)/n,span);
      await p.mouse.down();await p.mouse.move(x,y+delta*step,{steps:5});
      const preview=await p.innerText('#float');
      if(edge)assert.match(preview,edge==='a'?/开始日/:/结束日/);
      if(cancel)await press('Escape');
      await p.mouse.up();await settle();
      assert.ok(await p.isHidden('#pop'));
      return preview;
    }

    // 覆盖两个方向的拉伸与收缩。拖过另一端时止于单日，保留原 ID 和归属。
    for(const item of [solo,child]){
      const sub=item===child,group=o=>plan(sub?[host,o]:[o]),base=group(item);
      await show(base);
      const round=sub?'.point.in':'.point:not(.in)',line=sub?'.period.branch':'.period:not(.branch)';
      for(const edge of ['a','b']){
        const delta=edge==='a'?-2:2;
        const longer=group({...item,...(delta<0?dates(6,8):dates(8,10))});
        await matches(item.id,round);
        await drag(item.id,edge,delta,true);await check(base);assert.ok(await p.isDisabled('#undo'));
        assert.match(await drag(item.id,edge,delta),/3\s*天/);
        await matches(item.id,line);await check(longer);
        await undo();await check(base);await redo();await check(longer);
        await drag(item.id,edge,-2*delta);await matches(item.id,round);await check(base);
        await undo();await check(longer);await redo();await check(base);
        await show(base);
      }
      await drag(item.id,'',1);await check(group({...item,...dates(9)}));
      await undo();await open(item.id);await p.fill('#to',iso(7));await submit();
      assert.match(await p.innerText('#edit .error'),/结束日/);
      await p.fill('#to',iso(10));await submit();await check(group({...item,...dates(8,10)}));
      await open(item.id);await p.fill('#to','');await submit();await matches(item.id,round);await check(base);

      await open(item.id);await p.check('#critical');assert.ok(await p.isDisabled('#to'));await submit();
      const marked={...item,critical:true};
      await matches(item.id,'.point.critical');assert.equal(await shape(item.id).locator('.grip').count(),0);
      await drag(item.id,'',2);await check(group({...marked,...dates(10)}));
      await open(item.id);assert.ok(await p.isDisabled('#to'));await p.uncheck('#critical');await submit();
      await drag(item.id,'a',-2);await matches(item.id,line);
      await open(item.id);assert.ok(await p.isHidden('#critical'));await press('Escape');
    }

    // 同时验证起点与目标在任务线、单日图形之间转换后仍保留原箭头。
    const arrows=[arrow,{id:'back',from:'other',day:day(11),to:'solo'}];
    const long={...solo,...dates(8,10)};
    const sourcePlan=plan([long,other],arrows),collapsed=plan([solo,other],arrows);
    await show(sourcePlan);await drag('solo','b',-2);await check(collapsed);
    assert.equal(await p.locator('.arrow.outside').count(),1);
    await undo();await check(sourcePlan);await redo();await show(await download());await check(collapsed);
    assert.equal(await p.locator('.arrow').count(),2);
    await drag('solo','b',2);await check(sourcePlan);
    assert.equal(await p.locator('.arrow.outside').count(),0);

    // 拖动与卡片缩至同一天，已存在的子任务日期、跟随设置与箭头均不动。
    const parents=plan([host,child,fixed,other],[{...arrow,from:'host'}]);
    const short={...parents,items:[{...host,...dates(4)},child,fixed,other]};
    await show(parents);
    assert.match(await drag('host','b',-10),/新增工期外\s*2/);
    await check(short);await matches('host','.period');
    await undo();await check(parents);await open('host');await p.fill('#to','');await submit();
    await check(short);await show(await download());await check(short);await matches('host','.period');
    await open('host');assert.ok(await p.isHidden('#critical'));
    assert.equal(await p.locator('#linked [data-open]').count(),2);
    assert.ok(await p.isVisible('#linked [data-act=subtask]'));await press('Escape');
    const shifted={...short,items:[{...host,...dates(6)},{...child,...dates(10)},fixed,other]};
    await drag('host','',2);await check(shifted);await undo();await check(short);
    await open('host');await p.fill('#from',iso(6));await p.fill('#to',iso(6));await submit();await check(shifted);

    // 日期相同的安排在到期日不逾期，次日所有未完成项命中筛选。
    const overdue=plan([host,child,{...solo,p:'p2'},{...solo,id:'key',p:'p2',critical:true,...dates(6)},
      {...other,id:'done',status:'已完成',...dates(5,8)}]);
    const late=async expected=>{
      await p.click('#filter');await p.click('#filterOptions [data-act=late]');await settle();
      assert.deepEqual(await p.locator('.tag').evaluateAll(tags=>tags.flatMap(t=>t.dataset.key.split(',')).sort()),expected);
    };
    await show(overdue,8);await late(['key']);
    await show(overdue,9);await late(['child','key','solo']);
    for(const id of ['solo','child'])assert.match(await p.innerText('.tag[data-key='+id+'] .late'),/1\s*天/);
    await open('solo');await p.selectOption('#progress','已完成');await submit();assert.equal(await shape('solo').count(),0);
    await open('child');await p.fill('#to',iso(10));await submit();assert.equal(await shape('child').count(),0);
    await undo();await undo();await matches('child','.point.in');await matches('solo','.point');

    // 已完成的第一项不能盖住同日其他安排的逾期提示。
    await show(plan([{...solo,id:'first',status:'已完成'},solo]),9);
    assert.match(await p.innerText('.tag.multi'),/含逾期/);

    // 跳转到闰日，单击新建和拉伸跨月使用相同的日序号。
    await show(plan([]));
    await p.click('#range');await p.fill('#target','2028-02-29');await submit();await settle();
    const leap=Date.UTC(2028,1,29)/86400000;
    const view=record(await download()).plan.view;
    const lane=await p.locator('.lane').first().boundingBox();
    await p.mouse.click(lane.x+50,lane.y+12+(leap-view.start+.5)*(lane.height-24)/view.span);
    assert.equal(await p.inputValue('#from'),'2028-02-29');
    await p.fill('#title','闰日复核');await submit();
    const created=record(await download()).plan.items[0];
    assert.equal(created.a,leap);assert.equal(created.b,leap);
    await drag(created.id,'b',1);
    const extended=record(await download()).plan.items[0];
    assert.equal(extended.id,created.id);assert.equal(extended.b,leap+1);

    // 缩小视图，仍能命中单日及两日安排的中部和两端，跨月取消不得改变视图。
    await p.setViewportSize({width:320,height:760});
    const pair=[{...host,...dates(8,9)},{...child,...dates(8,9)}];
    const compact={start:day(-36),span:90,months:0};
    for(const second of [pair[1],child,{...solo,...dates(10)}]){
      await show(plan([pair[0],second],[],compact));
      for(const id of ['host',second.id]){
        for(const edge of ['a','b',''])await drag(id,edge,edge==='a'?-1:1,true);
      }
    }
    const small=plan([solo],[],{start:day(-36),span:90,months:0});
    await show(small);
    const range=await p.getAttribute('#range','title');
    await drag('solo','a',-10,true);await check(small);assert.equal(await p.getAttribute('#range','title'),range);
    await drag('solo','b',1);await check(plan([{...solo,...dates(8,9)}]));
    await drag('solo','',1);await check(plan([{...solo,...dates(9,10)}]));
    await drag('solo','a',1);await check(plan([{...solo,...dates(10)}]));
    await drag('solo','a',-10);await check(plan([{...solo,...dates(0,10)}]));
    await undo();await check(plan([{...solo,...dates(10)}]));
    assert.deepEqual(errors,[]);
    console.log(channel,'通过单日转换、里程碑、逾期、工期外、箭头、重开、撤销重做与窄屏拖动检查');
  }finally{await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});

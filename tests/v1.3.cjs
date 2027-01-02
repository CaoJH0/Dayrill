// node tests/v1.3.cjs [chrome|msedge]。离线浏览器，测试排期仅存在于内存或临时下载目录。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
const record = s => s.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const raw = record(html);
const start = Date.UTC(2027,4,1)/86400000;
const task = {id:'main',p:'p1',title:'舞台搭建',status:'进行中',a:start+2,b:start+4,note:''};
const at = a=>({a,b:a});
const node = {id:'n',p:'p1',title:'试灯',status:'未开始',...at(start+3),parent:'main',follow:true,note:''};
const fixed = {...node,id:'fixed',title:'场地交接',...at(start+1),follow:false,critical:true};
const other = {...task,id:'other',p:'p4',title:'展板印刷'};
const items = [task,node,fixed,other];
const settle = page => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));

async function test(channel) {
  const browser = await chromium.launch({channel,headless:true});
  try {
    const p = await browser.newPage({offline:true,viewport:{width:1280,height:810}});
    p.setDefaultTimeout(7500);
    const errors = [];
    p.on('pageerror',e=>errors.push(e.message));
    const url = 'https://dayrill.test/';
    let source;
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:source}));
    async function load(values=items,first=start) {
      const data = JSON.parse(raw);
      data.plan.items = values;
      data.plan.view = {start:first,span:7,months:0};
      source = html.replace(raw,()=>JSON.stringify(data));
      await p.goto(url);
      await settle(p);
    }
    async function download() {
      const [file] = await Promise.all([p.waitForEvent('download'),p.click('#download')]);
      const plan = JSON.parse(record(fs.readFileSync(await file.path(),'utf8'))).plan;
      await file.delete();
      return plan;
    }
    const act = k => p.click('[data-act="'+k+'"]:visible');
    const row = id => p.locator('.projectRow[data-p="'+id+'"]');
    const config = id => p.click('.colhead[data-p="'+id+'"] .config');
    const press = key => p.keyboard.press(key);
    const range = () => p.getAttribute('#range','title');
    const fit = async () => {await p.click('#span');await act('fit');await settle(p)};
    async function columns(order) {
      const read = sel => p.locator(sel).evaluateAll(els=>els.map(el=>{
        const {x,width} = el.getBoundingClientRect();
        return {id:el.dataset.p,x,width};
      }));
      const heads = await read('.colhead');
      assert.deepEqual(heads,await read('.lane'));
      assert.deepEqual(heads.map(h=>h.id),[...order].map(n=>'p'+n));
    }
    async function clean() {
      assert.equal(await p.isDisabled('#undo'),true);
      assert.doesNotMatch(await p.innerText('#storage'),/未保存/);
    }

    await load();
    await p.click('#projectView');
    await row('p2').locator('input').uncheck();
    await row('p3').locator('.fold-toggle').click();
    await act('done');
    await columns('1345');
    assert.ok((await p.locator('.lane.folded').boundingBox()).width<60);
    await p.click('.lane.folded .expand-project');
    assert.equal(await p.isVisible('#pop'),false);
    assert.equal(await p.locator('.folded').count(),0);
    await config('p3');await act('fold');
    await clean();
    await p.locator('[data-p="p4"] .name').dragTo(p.locator('[data-p="p1"] .name'));
    await columns('4135');
    await p.click('#restoreProjects');
    await columns('42135');
    await press('Control+z');await columns('12345');
    await config('p2');await act('hide');
    await p.locator('[data-p="p3"] .name').press('Alt+ArrowLeft');
    await columns('3145');
    await p.click('#restoreProjects');await columns('32145');
    await press('Control+z');
    await config('p1');await act('solo');await columns('1');
    assert.equal(await p.isDisabled('#redo'),false);
    assert.deepEqual((await download()).items,items);
    await p.setViewportSize({width:320,height:720});
    await p.click('#projectView');
    await row('p4').locator('input').check();
    await act('done');
    await columns('14');
    assert.equal(await p.locator('#scroller').evaluate(el=>el.scrollWidth-el.clientWidth),0);
    await p.click('#projectView');await row('p4').locator('.fold-toggle').click();await act('done');
    await press('Control+k');await p.fill('#searchInput','展板印刷');await press('Enter');await settle(p);
    assert.equal(await p.getAttribute('.tag.located','data-key'),'other');
    await p.click('#projectView');await row('p1').locator('.solo').click();await act('done');
    await config('p1');await act('delete');await act('confirm');
    await columns('2345');
    await press('Control+z');await columns('12345');
    await p.click('#projectView');
    for(const id of ['p1','p2','p3','p4'])await row(id).locator('.fold-toggle').click();
    assert.ok(await row('p5').locator('input').isDisabled());
    await row('p5').locator('.solo').click();await act('done');
    await columns('5');
    await p.click('#restoreProjects');
    await p.click('#project');await p.fill('#projectTitle','备用项目');await press('Enter');
    await press('Control+z');
    await p.mouse.move(2,2);
    await p.locator('.name').nth(1).focus();
    await press('Control+Shift+z');
    assert.equal(await p.locator('.name').last().innerText(),'备用项目');

    // 先隐藏再筛选，验证全排期视图涵盖全部列和工期外的固定子任务。
    await p.setViewportSize({width:1280,height:810});
    const far = {...fixed,...at(start+45)};
    await load([task,node,far,other]);
    await config('p4');await act('solo');
    await p.click('#filter');await act('critical');
    await fit();await columns('12345');
    assert.equal(await p.isVisible('#clearFilter'),false);
    assert.equal(await p.isVisible('#segments'),false);
    assert.equal(await p.isVisible('.point[data-key="fixed"]'),true);
    assert.equal(await p.locator('.period').count(),2);
    await clean();
    const spread=[task,{...other,a:start+1200,b:start+1202},{...fixed,...at(start+2500)}];
    await load(spread);
    await fit();
    assert.equal(await p.locator('#segmentPicker option').count(),3);
    await p.click('#segmentNext');
    assert.equal(await p.getAttribute('.tag','data-key'),'other');
    await p.selectOption('#segmentPicker','3');
    assert.equal(await p.isVisible('.point[data-key="fixed"]'),true);
    assert.equal(await p.isDisabled('#segmentNext'),true);
    await p.click('#segmentPrev');await p.click('#segmentExit');
    assert.equal(await p.isVisible('#segments'),false);
    await clean();

    // 查找期间把第一段改到末尾。返回应重新按日期定位，原来的第二段现在是第一段。
    async function locate(title){
      await press('Control+k');await p.fill('#searchInput',title);await press('Enter');await settle(p);
    }
    await load(spread);
    await fit();await p.click('#segmentNext');await settle(p);
    const oldRange=await range();
    await locate(task.title);
    assert.ok(await p.isHidden('#segments'));
    await press('Enter');
    await p.fill('#to','2037-05-05');await p.fill('#from','2037-05-03');await press('Control+Enter');
    await p.click('#searchBack');await settle(p);
    assert.equal(await p.inputValue('#segmentPicker'),'1');
    assert.equal(await range(),oldRange);
    assert.equal(await p.getAttribute('.tag','data-key'),'other');
    await press('Control+z');await clean();

    // 搜索期间删除原本单独查看的项目，不恢复已删除数据，也不意外展开所有隐藏列。
    await load();await config('p1');await act('solo');
    await locate(other.title);await config('p1');await act('delete');await act('confirm');
    await p.setViewportSize({width:320,height:720});
    await p.click('#searchBack');await settle(p);
    assert.equal(await p.locator('.lane:not(.folded)').count(),1);
    assert.equal(await p.locator('.lane[data-p=p1]').count(),0);
    assert.deepEqual((await download()).items,[other]);
    await press('Control+z');await clean();

    // 分段留白中露出上一段的任务时，仍滚到本段目标所在列。
    await p.setViewportSize({width:410,height:720});
    await load();
    const days = await p.locator('#plot').evaluate(el=>Math.floor((el.clientHeight-64)/2.75)-14);
    await load([{...task,a:start,b:start+days-1},{...other,p:'p5',a:start+days,b:start+days+1}]);
    await fit();await p.click('#segmentNext');await settle(p);
    const target = await p.locator('.tag[data-key="other"]').boundingBox();
    assert.ok(target.x>=84&&target.x+target.width<=399);
    // 日期上界让末段的留白全部落在左侧，返回时仍以末段实际内容定位。
    const endDay=Date.UTC(9999,11,31)/86400000;
    await load([{...task,a:endDay-days,b:endDay}]);
    await fit();await p.click('#segmentNext');await settle(p);
    assert.equal(await p.inputValue('#segmentPicker'),'2');
    await locate(task.title);await p.click('#searchBack');await settle(p);
    assert.equal(await p.inputValue('#segmentPicker'),'2');
    await load([]);await fit();await clean();
    assert.equal(await p.isVisible('.empty'),true);

    // 普通改期只替换被拖动的一列。固定子任务在工期外，不能随着工期线平移。
    await p.setViewportSize({width:1280,height:810});
    await load();
    const keepColumn = () => p.evaluate(()=>{
      window.kept=[document.querySelector('.grid'),document.querySelector('.lane[data-p=p4]'),
        document.querySelector('.tag[data-key=other]')];
    });
    const sameColumn = () => p.evaluate(()=>window.kept.every(el=>el.isConnected));
    async function moveDays(n,selector='.tag[data-key=main]'){
      const bar=await p.locator(selector).boundingBox();
      const unit=await p.locator('#plot').evaluate(el=>(el.clientHeight-24)/7);
      const x=bar.x+bar.width/2,y=bar.y+bar.height/2;
      await p.mouse.move(x,y);await p.mouse.down();
      await p.mouse.move(x,y+n*unit);
    }
    const fixedLabel = () => p.getAttribute('.point[data-key=fixed]','aria-label');
    const fixedBefore=await fixedLabel();
    await keepColumn();await moveDays(1);
    assert.ok(await sameColumn(),'普通拖动应保留日期轴和其他列');
    assert.equal(await fixedLabel(),fixedBefore);
    await columns('12345');
    await press('Escape');await p.mouse.up();await clean();
    assert.ok(await sameColumn());
    await moveDays(1);await p.mouse.up();
    assert.ok(await sameColumn(),'列宽不变时松手不应重建其他列');
    assert.deepEqual((await download()).items,[{...task,a:task.a+1,b:task.b+1},{...node,...at(node.a+1)},fixed,other]);
    await press('Control+z');await clean();
    for(const [sel,delta,expected] of [
      ['.period[data-key=main] [data-edge=a]',1,[{...task,a:task.a+1},node,fixed,other]],
      ['.period[data-key=main] [data-edge=b]',1,[{...task,b:task.b+1},node,fixed,other]],
      ['.point[data-key=fixed]',-1,[task,node,{...fixed,...at(fixed.a-1)},other]]
    ]){
      await keepColumn();await moveDays(delta,sel);await p.mouse.up();
      assert.ok(await sameColumn(),sel);
      assert.deepEqual((await download()).items,expected);
      await press('Control+z');await clean();
    }

    // 跨年平移时，已筛掉的跟随项仍计入预览，固定项新落到工期外。
    const dec=Date.UTC(2026,11,28)/86400000;
    const stage={...task,a:dec,b:dec+4},lamp={...node,...at(dec+2),status:'已完成'},key={...fixed,...at(dec+1)};
    const holiday=[stage,lamp,key];
    await load(holiday,dec);
    await p.click('#filter');await act('unfinished');
    await moveDays(3);
    const impact=await p.innerText('#float');
    for(const label of [/随任务移动\s*1/,/日期固定\s*1/,/已筛掉\s*1/,/新增工期外\s*1/])assert.match(impact,label);
    assert.doesNotMatch(impact,/试灯/);
    assert.equal(await p.locator('.point[data-key=n]').count(),0);
    await p.mouse.up();
    const shifted=[{...stage,a:dec+3,b:dec+7},{...lamp,...at(dec+5)},key];
    assert.deepEqual((await download()).items,shifted);
    await press('Control+z');await clean();
    assert.deepEqual((await download()).items,holiday);
    await press('Control+Shift+z');assert.deepEqual((await download()).items,shifted);
    await press('Control+z');
    await moveDays(3,'.period[data-key=main] [data-edge=a]');
    const resized=await p.innerText('#float');
    assert.match(resized,/子任务日期不变/);assert.match(resized,/新增工期外\s*2/);
    await press('Escape');await p.mouse.up();await clean();
    assert.deepEqual((await download()).items,holiday);
    assert.ok(await p.isEnabled('#redo'));

    // 跟随项已在工期外，最晚只能再移一天。预览与实际松手日期必须一致。
    const last={...node,...at(Date.UTC(9999,11,30)/86400000)};
    await load([task,last]);
    await moveDays(2);
    const limit=await p.innerText('#float');
    assert.match(limit,/5 月 4 日.*5 月 6 日/);
    assert.doesNotMatch(limit,/新增工期外\s*[1-9]/);
    await p.mouse.up();
    assert.deepEqual((await download()).items,[{...task,a:task.a+1,b:task.b+1},{...last,...at(last.a+1)}]);
    await press('Control+z');await clean();
    // 产生并行任务时需要重新分配列宽，检查相邻列与标题保持对齐。
    await load([...items,{...other,id:'next',p:'p1',a:start+5,b:start+6}]);
    await p.setViewportSize({width:800,height:810});await settle(p);
    // 撤销后 ResizeObserver 可能重建整列，在同一次页面求值中定位并测量。
    const width=()=>p.evaluate(()=>document.querySelector('.lane[data-p=p1]').getBoundingClientRect().width);
    const narrow=await width();
    assert.ok(narrow>0);
    await keepColumn();await moveDays(1);await p.mouse.up();await settle(p);
    assert.ok(await width()>narrow);
    assert.equal(await sameColumn(),false);
    await columns('12345');
    await press('Control+z');await columns('12345');assert.equal(await width(),narrow);

    // 指针停在边缘后不再发送移动事件，等待日期范围跨过一整屏。
    await p.setViewportSize({width:1280,height:810});
    await load();
    const original = await range();
    async function dragEdge(bottom) {
      const rect = await p.locator('#plot').boundingBox();
      const bar = await p.locator('.tag[data-key="main"]').boundingBox();
      const first = (await range()).slice(0,10);
      await p.mouse.move(bar.x+8,bar.y+8);
      await p.mouse.down();
      await p.mouse.move(bar.x+8,rect.y+(bottom?rect.height-2:2));
      await p.waitForFunction(({first,sign})=>{
        const current = document.querySelector('#range').title.slice(0,10);
        return sign*(Date.parse(current)-Date.parse(first))>=7*86400000;
      },{first,sign:bottom?1:-1});
      assert.equal(await p.isDisabled('#undo'),true);
    }
    await dragEdge(false);
    await press('Escape');await p.mouse.up();
    assert.equal(await range(),original);
    await clean();
    await keepColumn();await dragEdge(true);
    assert.equal(await sameColumn(),false);
    await p.mouse.up();
    const destination = await range();
    const moved = (await download()).items;
    const delta = moved[0].a-task.a;
    assert.ok(delta>=7);
    assert.deepEqual(moved,[{...task,a:task.a+delta,b:task.b+delta},{...node,...at(node.a+delta)},fixed,other]);
    await press('Control+z');await clean();
    assert.equal(await range(),original);
    assert.deepEqual((await download()).items,items);
    await press('Control+Shift+z');
    assert.equal(await range(),destination);
    assert.deepEqual((await download()).items,moved);
    await p.click('#filter');await act('week');
    const thisWeek = await range();
    await press('Control+z');
    assert.equal(await range(),thisWeek);
    // 跨月、并行任务、移向按钮时略微越过日期分界、Shift 误拖和普通拖动。
    const firstDay=Date.UTC(2027,1,26)/86400000;
    const a={...task,a:firstDay,b:firstDay+6},b={...a,id:'parallel',title:'背景绘制'};
    await load([a,b],firstDay);
    const line=await p.locator('.period[data-key=main]').boundingBox();
    const x=line.x+8,y=line.y+line.height*3/7-2;
    await p.mouse.move(x,y);
    await p.waitForSelector('#nodePreview');
    assert.match(await p.innerText('#nodePreview'),/2 月 28 日 · 舞台搭建[\s\S]*Shift/);
    const plus=await p.locator('#quickNode').boundingBox();
    // 从分界前一刻斜向移入按钮，落点已经到了次日。
    await p.mouse.move(plus.x+18,y+6,{steps:6});
    assert.match(await p.innerText('#guideDate'),/2月28日/);
    await p.mouse.click(plus.x+18,y+6);
    assert.equal(await p.inputValue('#from'),'2027-02-28');
    assert.equal(await p.inputValue('#association'),'main');await press('Escape');
    const adjacent=await p.locator('.period[data-key=parallel]').boundingBox();
    await p.mouse.move(adjacent.x+8,y+10);
    assert.match(await p.getAttribute('#quickNode','aria-label'),/3 月 1 日 · 背景绘制/);
    await p.mouse.move(x,y);await p.keyboard.down('Shift');
    await p.mouse.down();await p.mouse.move(x+18,y+60);await p.mouse.up();
    await p.keyboard.up('Shift');assert.ok(await p.isHidden('#pop'));await clean();
    for(const [at,date] of [[line.y+2,'2027-02-26'],[line.y+line.height-2,'2027-03-04']]){
      await p.keyboard.down('Shift');await p.mouse.click(x,at);await p.keyboard.up('Shift');
      assert.equal(await p.inputValue('#from'),date);await press('Escape');
    }
    await p.mouse.click(x,y);assert.equal(await p.getAttribute('#pop','aria-label'),'编辑主任务');
    await press('Escape');await p.mouse.move(x,y+5);
    await p.mouse.wheel(0,120);await settle(p);assert.ok(await p.isHidden('#quickNode'));
    await p.click('#more');await settle(p);assert.ok(await p.isHidden('#quickNode'));
    await clean();assert.deepEqual((await download()).items,[a,b]);
    await p.setViewportSize({width:320,height:660});await settle(p);
    await p.locator('.period[data-key=main]').hover();await p.waitForSelector('#nodePreview');
    const tip=await p.locator('#hint').boundingBox(),button=await p.locator('#quickNode').boundingBox();
    assert.ok(tip.y+tip.height<=button.y||tip.y>=button.y+button.height,'窄窗口下不要遮住添加按钮');
    await p.click('#quickNode');assert.equal(await p.inputValue('#association'),'main');await press('Escape');
    await clean();
    assert.deepEqual(errors,[]);
    console.log(channel,'通过任务线快捷添加、项目对照、隐藏排序、恢复、完整导出、分段浏览、改期预览与跨屏拖动检查');
  } finally {await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});

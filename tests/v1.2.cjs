// node tests/v1.2.cjs [chrome|msedge]。所有请求均在离线浏览器中处理。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
const record = s => s.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const data = JSON.parse(record(html));
const day = Date.UTC(2026,11,30)/86400000;
const iso = d => new Date(d*86400000).toISOString().slice(0,10);
const item = (id,p,title,a,b,status,fields={}) => ({
  id,p,title,a:day+a,...(b==null?{}:{b:day+b}),status,note:'',...fields
});
data.plan.projects[4].name = '市集推广';
data.plan.view = {start:day-3,span:14,months:0};
data.plan.items = [
  item('a','p1','场地筹备',-2,4,'进行中',{note:'检查灯光'}),
  item('b','p1','场地确认',1,null,'已完成',{parent:'a',follow:true,critical:true,note:'确认原图'}),
  item('c','p1','固定验收',7,null,'未开始',{parent:'a',follow:false}),
  item('d','p2','广告投放',-3,-1,'未开始'),
  item('e','p3','印刷',-2,0,'已完成'),
  item('f','p4','开幕',6,null,'未开始',{critical:true}),
  item('g','p5','市集拍摄',72,80,'未开始',{note:'[v2] 室内拍摄 <b>复核</b>'})
];
const fixture = html.replace(record(html),()=>JSON.stringify(data));
const settle = page => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));

async function test(channel) {
  const browser = await chromium.launch({channel,headless:true});
  try {
    const page = await browser.newPage({offline:true,timezoneId:'UTC',viewport:{width:1440,height:825}});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date(day*86400000));
    const url = 'https://dayrill.test/';
    await page.route(url,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:fixture}));
    const load = async () => {await page.goto(url);await settle(page)};
    const press = key => page.keyboard.press(key);
    const filter = async mode => {
      await page.click('#filter');
      await page.click('#filterOptions [data-act="'+mode+'"]');
      await settle(page);
    };
    const visible = async ids => {
      const actual = await page.locator('.tag').evaluateAll(els=>els.flatMap(el=>el.dataset.key.split(',')).sort());
      assert.deepEqual(actual,[...ids].sort());
    };
    const download = async () => {
      const [file] = await Promise.all([page.waitForEvent('download'),page.click('#download')]);
      const plan = JSON.parse(record(fs.readFileSync(await file.path(),'utf8'))).plan;
      await file.delete();
      return plan;
    };
    const search = async query => {
      await press('Control+k');
      await page.fill('#searchInput',query);
    };
    const range = () => page.getAttribute('#range','title');
    await load();
    const originalRange = await range();
    assert.match((await page.textContent('#range')).replace(/\s/g,''),/2026年12月27日–2027年1月9日/);
    assert.equal(await page.locator('.weekend').count(),3);
    const plot = await page.locator('#plot').boundingBox();
    await page.mouse.move(plot.x+142,plot.y+12+(plot.height-24)*3.5/14);
    assert.equal(await page.textContent('#guideDate'),'12月30日周三');
    assert.equal(await page.isVisible('#dateGuide'),true);
    await page.mouse.move(1,1);
    assert.equal(await page.isVisible('#dateGuide'),false);

    await filter('unfinished'); await visible('acdf');
    await filter('late'); await visible('d');
    await filter('week'); await visible('abef');
    assert.match(await range(),/2026-12-30 至 2027-01-05/);
    await page.click('#next');await press('t');
    assert.match(await range(),/2026-12-30 至 2027-01-05/);
    await page.clock.setFixedTime(new Date((day+1)*86400000));
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.match(await range(),/2026-12-31 至 2027-01-06/);
    await visible('abcf');
    await page.clock.setFixedTime(new Date(day*86400000));
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await filter('critical'); await visible('bf');
    assert.equal(await page.locator('.point.in.critical').count(),1);
    assert.deepEqual(await download(),data.plan);
    await page.click('#clearFilter'); await visible('abcdef');
    assert.equal(await range(),originalRange);
    assert.equal(await page.isDisabled('#undo'),true);
    assert.doesNotMatch(await page.innerText('#storage'),/未保存/);

    // 只显示父任务时复制，验证隐藏节点、固定日期和关键标志全部保留。
    await filter('doing'); await visible('a');
    await page.hover('.tag.t');
    await press('Control+d');
    const copyPlan = await download();
    const [copy,following,fixed] = copyPlan.items.slice(data.plan.items.length);
    assert.equal(copyPlan.items.length,10);
    assert.equal(new Set(copyPlan.items.map(o=>o.id)).size,10);
    assert.deepEqual(copy,{...data.plan.items[0],id:copy.id,title:'场地筹备 · 副本'});
    assert.deepEqual(following,{...data.plan.items[1],id:following.id,parent:copy.id});
    assert.deepEqual(fixed,{...data.plan.items[2],id:fixed.id,parent:copy.id});
    await press('Control+z'); await visible('a');
    assert.doesNotMatch(await page.innerText('#storage'),/未保存/);
    await press('Control+Shift+z');
    assert.deepEqual(await download(),copyPlan);
    await page.click('#clearFilter');
    await page.click('.tag[data-key="'+copy.id+'"]');
    await page.fill('#from',iso(copy.a+1));
    await page.fill('#to',iso(copy.b+1));
    await page.click('#edit [type=submit]');
    const moved = (await download()).items;
    assert.deepEqual(moved.slice(0,7),data.plan.items);
    assert.equal(moved[8].a,following.a+1);
    assert.equal(moved[9].a,fixed.a);
    await page.click('#undo');await page.click('#redo');
    assert.deepEqual((await download()).items,moved);
    await press('Control+z');
    await page.click('.point[data-key="f"]');
    await page.uncheck('#critical');
    await page.click('#edit [type=submit]');
    assert.equal(await page.isDisabled('#redo'),true);
    await filter('critical');
    await visible(['b',following.id]);
    await press('Control+z');
    await visible(['b',following.id,'f']);

    // 跨月、跨列、清除筛选和重排同时发生时，定位仍应保留焦点。
    await load();
    await page.setViewportSize({width:320,height:720});
    await filter('doing');
    await search('[v2]');
    assert.equal(await page.locator('#searchResults b').count(),0);
    assert.match(await page.innerText('#searchResults'),/<b>复核<\/b>/);
    await press('Enter');await settle(page);
    assert.equal(await page.isVisible('#clearFilter'),false);
    assert.equal(await page.getAttribute('.tag.located:focus','data-key'),'g');
    const target = await page.locator('.tag.located').boundingBox();
    assert.ok(target.x>=84&&target.x+target.width<=309);
    assert.match(await range(),/2027-03/);
    await press('t');
    assert.match(await range(),/2026-12/);
    await search('市集');
    await page.click('#searchResults [role=option]:first-child');
    assert.equal(await page.innerText('.name.located'),'市集推广');
    await search('场地');
    await press('ArrowDown'); await press('Enter');await settle(page);
    assert.equal(await page.getAttribute('.tag.located','data-key'),'b');
    await search('无匹配内容');
    assert.match(await page.innerText('#searchStatus'),/未找到/);
    await press('Escape');

    await load();
    await page.setViewportSize({width:1280,height:810});
    await page.click('.tag[data-key="a"]');
    await page.fill('#note','草稿');
    await press('t');
    assert.equal(await page.inputValue('#note'),'草稿t');
    await page.click('[data-act=duplicate]');
    const draft = await download();
    assert.deepEqual(draft.items[0],data.plan.items[0]);
    assert.equal(draft.items[7].note,'草稿t');
    assert.deepEqual(errors,[]);
    console.log(channel,'通过搜索定位、筛选、节点标记、复制、重做、日期辅助和完整导出检查');
  } finally {
    await browser.close();
  }
}

(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});

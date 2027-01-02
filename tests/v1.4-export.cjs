// node tests/v1.4-export.cjs [chrome|msedge]。在离线浏览器中核对画布绘制内容和真实下载。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
const raw = html.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const start = Date.UTC(2026,11,28)/86400000;
const projects = ['场地','节目','物料','摊位','设计','结算'].map((name,i)=>({name,id:'p'+i}));
const node = (id,p,a,more={})=>({id,title:id,p,a:start+a,b:start+a,status:'未开始',note:'私密备注',...more});
const items = [
  node('搭建','p0',-2,{b:start+4000,status:'进行中'}),
  node('灯光','p0',4,{parent:'搭建',follow:false,critical:true}),
  node('排练','p1',0),node('路牌','p2',6),node('招募','p3',1,{status:'已完成'}),
  node('付尾款','p5',3),node('回访','p0',29),node('范围外','p1',30,{status:'已完成'})
];
async function test(channel) {
  const browser = await chromium.launch({channel,headless:true});
  try {
    const p = await browser.newPage({offline:true,viewport:{width:1280,height:810}});
    p.setDefaultTimeout(7000);
    const errors = [], downloads = [], url = 'https://dayrill.test/';
    p.on('pageerror',e=>errors.push(e.message));
    p.on('download',d=>downloads.push(d.suggestedFilename()));
    // 记录实际写入每页的文字，避免依赖 OCR 或特定系统的字体像素。
    await p.addInitScript(()=>{
      const proto = CanvasRenderingContext2D.prototype;
      const fillText = proto.fillText, fillRect = proto.fillRect;
      proto.fillRect = function(...args){
        if(this.canvas.id==='shareCanvas'&&args[0]===0&&args[1]===0)window.labels=[];
        return fillRect.apply(this,args);
      };
      proto.fillText = function(...args){
        if(this.canvas.id==='shareCanvas')window.labels.push(args[0]);
        return fillText.apply(this,args);
      };
    });
    let source;
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:source}));
    async function load(values,columns=projects,view={start,span:7,months:0}) {
      const data = JSON.parse(raw);
      data.plan = {projects:columns,items:values,view};
      source = html.replace(raw,()=>JSON.stringify(data));
      await p.goto(url);
      await p.waitForSelector('.lane');
    }
    const act = k=>p.click('[data-act="'+k+'"]:visible');
    const labels = ()=>p.evaluate(()=>window.labels.join('|'));
    const esc = ()=>p.keyboard.press('Escape');
    const open = ()=>p.click('#exportPlan');
    const box = id=>p.locator('#shareProjects input[value="'+id+'"]');
    const selected = ()=>p.locator('#shareProjects input:checked').evaluateAll(inputs=>inputs.map(el=>el.value));
    const projectList = async show=>{
      if(await p.locator('#shareProjects').evaluate(el=>el.open)!==show)await p.click('#shareProjects > summary');
    };
    const image = async type=>Buffer.from(await p.locator('#shareCanvas').evaluate((c,t)=>
      c.toDataURL('image/'+t,.95).split(',')[1],type),'base64');
    async function download(button){
      const [d] = await Promise.all([p.waitForEvent('download'),p.click(button)]);
      const bytes = fs.readFileSync(await d.path());
      await d.delete();
      return bytes;
    }
    async function invalid(reason){
      assert.match(await p.innerText('#shareError'),reason);
      assert.ok(await p.isHidden('#shareCanvas'));
      assert.ok(await p.isDisabled('#sharePng')&&await p.isDisabled('#sharePdf'));
    }
    // 从第一页逐页核对文字和实际下载。PDF 每张内嵌图应与对应预览的 JPEG 完全相同。
    async function sheets(){
      const pages=[],images=[];
      do{
        const body=await labels();
        assert.match(body,/Dayrill\s*·\s*日溪/);
        assert.doesNotMatch(body,/私密备注|CaoJH0|Copyright|CC BY-NC/);
        pages.push(body);
        images.push(await image('jpeg'));
        const png=await download('#sharePng');
        assert.ok(png.equals(await image('png')),'PNG 应和预览第 '+pages.length+' 页一致');
        if(await p.isDisabled('[data-act=forward]'))break;
        assert.ok(pages.length<120);
        await act('forward');
      }while(true);
      const pdf=await download('#sharePdf');
      assert.equal((pdf.toString('latin1').match(/\/Type \/Page /g)||[]).length,pages.length);
      let offset=0;
      for(const [i,img] of images.entries()){
        offset=pdf.indexOf(img,offset);
        assert.ok(offset>=0,'PDF 应和预览第 '+(i+1)+' 页一致');
        offset+=img.length;
      }
      return pages;
    }

    await load(items);
    const range = await p.getAttribute('#range','title');
    await open();
    assert.equal(await p.inputValue('#shareStart'),'2026-12-28');
    assert.equal(await p.inputValue('#shareEnd'),'2027-01-03');
    assert.ok(await p.isDisabled('#shareStart'));
    assert.match(await p.innerText('#shareScope'),/已选 5 个项目.*6 项安排/);
    assert.deepEqual(await selected(),['p0','p1','p2','p3','p5']);
    assert.ok(await p.isDisabled('[data-act=forward]'));
    assert.match(await labels(),/结算.*付尾款/);
    assert.doesNotMatch(await labels(),/设计/);
    await projectList(true);
    assert.match(await box('p0').locator('..').innerText(),/2\s*项/);
    assert.match(await box('p4').locator('..').innerText(),/空列/);
    await box('p4').check();
    await projectList(false);
    assert.match(await p.innerText('#shareScope'),/已选 6 个项目.*6 项安排/);
    assert.match(await labels(),/场地.*续 · 搭建.*灯光.*节目.*排练.*物料.*路牌/);
    assert.doesNotMatch(await labels(),/私密备注|回访|付尾款|范围外|另存副本|导出/);
    await p.click('#shareCanvas');
    assert.equal(await p.getAttribute('#shareCanvas','aria-pressed'),'true');
    await p.click('#shareCanvas');
    const first = await image('jpeg');
    await act('forward');
    assert.match(await labels(),/2026-12-28.*2027-01-03.*摊位.*招募.*设计.*结算.*付尾款/);
    const second = await image('jpeg');
    const png = await download('#sharePng');
    assert.match(downloads.at(-1),/-p2\.png$/);
    assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
    assert.ok(png.equals(await image('png')),'PNG 应和正在预览的第 2 页一致');
    const pdf = await download('#sharePdf'), text = pdf.toString('latin1');
    assert.match(downloads.at(-1),/\.pdf$/);
    assert.match(text,/^%PDF-1\.4/);
    assert.match(text,/\/Count 2 .*\/MediaBox \[0 0 841\.89 595\.28\]/);
    assert.equal((text.match(/\/Type \/Page /g)||[]).length,2);
    assert.ok(pdf.indexOf(first)>0&&pdf.indexOf(second)>pdf.indexOf(first),'PDF 两页应与预览一致，顺序不受当前页影响');
    const xref = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
    assert.equal(text.slice(xref,xref+4),'xref');
    const rows = [...text.slice(xref).matchAll(/(\d{10}) 00000 n\r\n/g)];
    assert.equal(rows.length,7);
    rows.forEach((row,i)=>assert.ok(text.startsWith((i+1)+' 0 obj',Number(row[1]))));

    await act('custom');
    const top = (await p.locator('#shareStart').boundingBox()).y;
    await p.fill('#shareEnd','2026-12-27');await invalid(/早于/);
    assert.ok(Math.abs((await p.locator('#shareStart').boundingBox()).y-top)<2,'日期有误时不要移动输入框');
    await p.fill('#shareEnd','');await invalid(/有效/);
    await p.fill('#shareEnd','9999-12-31');await invalid(/缩短/);
    await p.fill('#shareStart','2050-01-01');await invalid(/没有/);
    await p.fill('#shareStart','2026-12-28');await p.fill('#shareEnd','2027-01-26');
    const all = [];
    while(true){
      all.push(await labels());
      if(await p.isDisabled('[data-act=forward]'))break;
      await act('forward');
    }
    assert.equal(all.length,3,'省略最后一组完全空白的页面');
    assert.match(all[2],/2027-01-12.*2027-01-26.*场地.*续 · 搭建.*回访/);
    assert.doesNotMatch(all.join('|'),/范围外|私密备注/);
    await act('current');assert.equal(await p.inputValue('#shareEnd'),'2027-01-03');
    await esc();
    assert.equal(await p.getAttribute('#range','title'),range);
    assert.ok(await p.isDisabled('#undo'));
    assert.equal(downloads.length,2);

    await p.click('#projectView');
    await p.locator('.projectRow[data-p=p1] input').uncheck();
    await p.click('.projectRow[data-p=p2] .fold-toggle');await act('done');
    await p.click('#filter');await act('unfinished');
    await p.setViewportSize({width:320,height:660});
    await open();
    assert.deepEqual(await selected(),['p0','p5']);
    assert.equal(await box('p1').count()+await box('p2').count(),0);
    assert.match(await labels(),/灯光.*付尾款/);
    assert.doesNotMatch(await labels(),/节目|排练|物料|路牌|招募|私密备注/);
    assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth&&document.querySelector('#pop').scrollWidth<=document.querySelector('#pop').clientWidth));
    await act('custom');
    await p.fill('#shareEnd','2027-01-01');await p.fill('#shareStart','2027-01-01');
    assert.deepEqual(await selected(),['p0']);
    assert.match(await labels(),/灯光/);assert.doesNotMatch(await labels(),/付尾款/);
    await esc();
    assert.equal(await p.locator('.lane').count(),5);
    assert.equal(await p.locator('.lane.folded').count(),1);
    assert.ok(await p.isVisible('#clearFilter'));
    assert.ok(await p.isDisabled('#undo'));

    // 查找临时展开「节目」并清除筛选。返回后，实际下载也应只含原日期范围内的两列。
    await p.keyboard.press('Control+k');await p.fill('#searchInput','范围外');await p.keyboard.press('Enter');
    assert.ok(await p.isHidden('#clearFilter'));
    await open();assert.deepEqual(await selected(),['p0','p1']);
    assert.match(await labels(),/节目.*范围外/);await esc();
    await p.click('#searchBack');await open();
    assert.deepEqual(await selected(),['p0','p5']);
    const restored=await sheets();
    assert.equal(restored.length,1);
    assert.match(restored[0],/2026-12-28.*2027-01-03.*场地.*灯光.*结算.*付尾款/);
    assert.doesNotMatch(restored[0],/节目|排练|范围外|回访|物料|路牌|招募/);
    await esc();

    // 320px 下八个项目只有六个匹配。切换日期和选择范围均不影响甘特图本身。
    const eight=Array.from({length:8},(_,i)=>({id:'p'+i,name:'展区'+i}));
    const exhibits=eight.map(({id},i)=>node('展品'+i,id,i===5?10:i%6,i===6?{status:'已完成'}:{}));
    await load(exhibits,eight);
    await p.click('#filter');await act('unfinished');
    await p.locator('#scroller').evaluate(el=>el.scrollLeft=el.scrollWidth);
    const view=()=>p.evaluate(()=>[document.querySelector('#range').title,document.querySelector('#scroller').scrollLeft,
      document.querySelector('#clearFilter').innerText,document.querySelector('#storage').innerText,
      Array.from(document.querySelectorAll('.lane'),el=>el.dataset.p)]);
    const before=await view();
    assert.ok(before[1]>0);
    await open();await projectList(true);
    assert.ok(await p.evaluate(()=>document.querySelector('#pop').scrollWidth<=document.querySelector('#pop').clientWidth));
    assert.deepEqual(await selected(),['p0','p1','p2','p3','p4','p7']);
    for(const {id,name} of eight){
      const label=await box(id).locator('..').innerText();
      assert.ok(label.includes(name));
      assert.match(label,id==='p5'||id==='p6'?/空列/:/1\s*项/);
    }
    await act('all');assert.deepEqual(await selected(),eight.map(p=>p.id));
    await act('none');await invalid(/项目/);
    assert.deepEqual(await selected(),[]);
    await box('p1').check();await box('p7').check();
    assert.match(await p.innerText('#shareScope'),/已选 2 个项目.*2 项安排/);
    await projectList(false);
    const chosen=await sheets();
    assert.equal(chosen.length,1);
    assert.match(chosen[0],/展区1.*展品1.*展区7.*展品7/);
    assert.doesNotMatch(chosen[0],/展[区品][023456]/);
    await act('custom');await p.fill('#shareEnd','2027-01-07');
    assert.deepEqual(await selected(),['p1','p7']);
    await projectList(true);
    assert.match(await box('p5').locator('..').innerText(),/1\s*项/);
    await act('matched');
    assert.deepEqual(await selected(),['p0','p1','p2','p3','p4','p5','p7']);
    await esc();assert.deepEqual(await view(),before);
    assert.ok(await p.isDisabled('#undo'));
    await open();assert.deepEqual(await selected(),['p0','p1','p2','p3','p4','p7']);await esc();

    // 最后一组全为空列，仍应保留手选的项目作对照。
    await load([node('唯一安排','p0',0)]);await open();
    assert.deepEqual(await selected(),['p0']);
    await projectList(true);await act('all');await projectList(false);
    const comparison=await sheets();
    assert.equal(comparison.length,2);
    assert.match(comparison[0],/场地.*唯一安排.*节目.*物料/);
    assert.match(comparison[1],/2026-12-28.*摊位.*设计.*结算/);
    assert.doesNotMatch(comparison[1],/唯一安排/);
    await esc();

    // 滚动暂停在一天中间时，屏外节点仅在指定整日范围时导出。
    await load([node('屏外','p0',0),node('可见','p0',1)],projects.slice(0,1),{start:start+.8,span:5,months:0});
    assert.equal(await p.locator('.point[data-key="屏外"]').count(),0);
    await open();
    assert.match(await labels(),/可见/);assert.doesNotMatch(await labels(),/屏外/);
    await act('custom');assert.match(await labels(),/屏外/);
    await esc();

    // 单日超过一页、并行任务需要拆列时，续页仍应能找到每一个名称。
    await load(Array.from({length:52},(_,i)=>node('条目'+i,'p0',i<7?-1:0,{b:start})),projects.slice(0,1));
    await open();
    const names = [];
    do {
      assert.match(await labels(),/2026-12-28.*场地/);
      names.push(...(await labels()).match(/条目\d+/g)||[]);
      if(await p.isDisabled('[data-act=forward]'))break;
      await act('forward');
    }while(names.length<=52);
    assert.equal(names.length,52);
    assert.equal(new Set(names).size,52);
    await esc();

    // 同日开始的五列、每列五项并行任务。按绘制顺序拼接换行文字，检查每个完整名称。
    await p.setViewportSize({width:1280,height:810});
    const five=projects.slice(0,5);
    const parallel=five.flatMap(({id},j)=>Array.from({length:5},(_,k)=>
      node('t'+j+k,id,0,{b:start+3,title:'海滨艺术市集联排第'+(j+1)+'区第'+(k+1)+'组'})));
    await load(parallel,five);await open();
    const dense=await sheets();
    for(const o of parallel){
      const page=dense.find(s=>s.replaceAll('|','').includes(o.title));
      assert.ok(page,'缺少完整名称 '+o.title);
      assert.match(page,/2026-12-28|名称索引/);
    }
    for(const project of five)assert.ok(dense.some(s=>s.includes(project.name)));
    await esc();

    // 极长标题若需索引，核对索引中完整文字和图上的编号。排除的项目不得出现在索引。
    const veryLong='南岸水上剧场设备'.repeat(18);
    const projectName='海岸文化艺术巡演'.repeat(18)+'终场';
    const indexed=[node('big','p0',0,{title:'总装'+veryLong,b:start+3,status:'已完成'}),
      node('small','p0',1,{title:veryLong+'验收',parent:'big',follow:true}),
      node('excluded','p1',2,{title:'排除条目'+veryLong,b:start+5,status:'已完成'})];
    await load(indexed,[{id:'p0',name:projectName},{id:'p1',name:'排除项目'}]);await open();
    await projectList(true);await box('p1').uncheck();await projectList(false);
    const long=await sheets();
    const index=long.filter(s=>s.includes('名称索引')),charts=long.filter(s=>!s.includes('名称索引'));
    assert.ok(index.length&&charts.length);
    for(const name of [projectName,indexed[0].title,indexed[1].title]){
      assert.ok(long.some(s=>s.replaceAll('|','').includes(name)),'索引和正页中均未找到 '+name);
    }
    const codes=index.join('|').match(/[TPN]\d{2,}/g)||[];
    for(const prefix of ['P','T','N'])assert.ok(codes.some(code=>code.startsWith(prefix)));
    for(const code of codes)assert.ok(charts.some(s=>s.includes(code)),code+' 缺少图中对应编号');
    assert.doesNotMatch(long.join('|'),/排除项目|排除条目/);
    await esc();
    await p.click('#filter');await act('unfinished');await open();
    const filtered=(await sheets()).join('');
    assert.ok(filtered.replaceAll('|','').includes(indexed[1].title));
    assert.doesNotMatch(filtered,/总装|T\d{2,}|任务见第|排除项目|排除条目/);
    await esc();

    // 主任务同时拥有单日及多日子任务。跨页时互引，排除主任务后不输出其信息。
    const family=[
      node('root','p0',1,{title:'保密主任务',b:start+21,status:'已完成'}),
      node('child','p0',6,{title:'灯光安装',b:start+23,parent:'root'}),
      node('subpin','p0',3,{title:'试灯',parent:'root'}),
      node('later','p0',48,{title:'撤场收尾',b:start+51,parent:'root',follow:false})];
    // 第一页中段仅有一个子任务。检查两边的橙红色轮廓和中间的白底。
    async function checkRing(){
      const band=await p.locator('#shareCanvas').evaluate(canvas=>{
        const row=canvas.getContext('2d').getImageData(0,Math.round(canvas.height*.6),canvas.width,1).data;
        const red=[];
        for(let i=0;i<row.length;i+=4)if(row[i]-row[i+1]>60)red.push(i/4);
        const mid=Math.round((red[0]+red.at(-1))/2)*4;
        return {red,center:[...row.slice(mid,mid+3)]};
      });
      assert.ok(band.red.length>=4&&band.red.at(-1)-band.red[0]>band.red.length);
      assert.deepEqual(band.center,[255,255,255]);
      return band.red;
    }
    await load(family,projects.slice(0,1),{start,span:60,months:0});await open();
    const onMain=await checkRing();
    const familyPages=await sheets();
    assert.equal(familyPages.length,3);
    assert.match(familyPages[0],/T01.*保密主任务.*子任务见第 3 页.*试灯.*主任务 T01.*灯光安装.*主任务 T01/);
    assert.match(familyPages[1],/续 · 灯光安装.*工期外.*主任务 T01/);
    assert.match(familyPages[2],/撤场收尾.*固定.*工期外.*主任务 T01.*见第 1 页/);
    await esc();await p.click('#filter');await act('unfinished');await open();
    assert.deepEqual(await checkRing(),onMain,'筛掉主任务后，子任务应保留原来的长圆');
    const childrenOnly=(await sheets()).join('|');
    assert.match(childrenOnly,/试灯.*灯光安装.*撤场收尾/);
    assert.doesNotMatch(childrenOnly,/保密主任务|主任务 T|子任务见第/);
    await esc();

    // 单日主任务仍有工期线。隐藏主任务时，单日子任务和里程碑仍为空心。
    const single=[node('筹备','p0',1,{status:'已完成'}),node('校对','p0',3,{parent:'筹备'}),
      node('交稿','p0',4,{parent:'筹备',critical:true}),node('回访','p0',5)];
    await load(single,projects.slice(0,1));
    for(const hidden of [false,true]){
      if(hidden){await p.click('#filter');await act('unfinished')}
      await open();
      const body=(await sheets()).join('|');
      assert.match(body,/主任务.*子任务（单日 \/ 多日）.*独立节点.*里程碑.*校对.*交稿.*回访/);
      assert.doesNotMatch(body,/关联节点|关键节点|持续任务/);
      if(hidden)assert.doesNotMatch(body,/筹备|T01|工期外/);
      else assert.match(body,/T01.*筹备.*校对.*工期外.*主任务 T01/);
      const shapes=await p.locator('#shareCanvas').evaluate(canvas=>{
        const ctx=canvas.getContext('2d');
        const row=d=>ctx.getImageData(300,Math.round((122+664*(d+.5)/7)*2),80,1).data;
        const green=row(1).some((n,i,p)=>i%4===0&&p[i+1]-n>40);
        const hollow=[3,4,5].map(d=>{
          const line=row(d),xs=[];
          for(let x=0;x<line.length;x+=4)if(line[x]-line[x+1]>60)xs.push(x);
          if(!xs.length)return null;
          return line[4*Math.round((xs[0]+xs.at(-1))/8)+1]>220;
        });
        return {green,hollow};
      });
      assert.deepEqual(shapes,{green:!hidden,hollow:[true,true,false]});
      await esc();
    }

    // 一条超长任务每页覆盖 24 天，跨页只需一份索引。119 张图加索引可导出，120 张图加索引超限。
    const lastDay=pages=>new Date((start+24*pages-1)*86400000).toISOString().slice(0,10);
    await load([node('long','p0',0,{title:veryLong,b:start+24*120-1})],projects.slice(0,1));
    await open();await act('custom');await p.fill('#shareEnd',lastDay(119));
    assert.match(await p.innerText('#shareCount'),/^1 \/ 120 页$/);
    assert.match(await labels(),/完整名称见第 120 页/);
    assert.ok(await p.isEnabled('#sharePdf'));
    await p.fill('#shareEnd',lastDay(120));await invalid(/超过 120 页/);
    await esc();

    // 跨年任务出现在前两页，固定的单日子任务在第三页。编号与双向页码均须可追踪。
    const linked=[node('owner','p0',2,{title:'跨年演出',b:start+25,status:'已完成'}),
      node('fixed','p0',51,{title:'设备归还',parent:'owner',follow:false})];
    await load(linked,projects.slice(0,1),{start,span:60,months:0});await open();
    const chain=await sheets();
    assert.equal(chain.length,3);
    assert.match(chain[0],/2026-12-28.*跨年演出/);
    assert.match(chain[1],/续 · 跨年演出/);
    assert.match(chain[2],/设备归还/);
    const id=chain[0].match(/T\d{2,}/)?.[0];
    assert.ok(id&&chain.every(s=>s.includes(id)),'跨页的主任务和子任务应使用同一主任务编号');
    assert.match(chain[0],/子任务见第\s*3\s*页/);
    assert.match(chain[2],/固定/);
    assert.match(chain[2],/主任务 T01\s*见第\s*1\s*页/);
    // 同一单日子任务按日期、按筛选分别导出，主任务未入选时不显示其标题、编号或页码。
    async function checkIsolated(){
      const pages=await sheets();
      assert.match(pages.join('|'),/设备归还/);
      assert.doesNotMatch(pages.join('|'),/跨年演出|T\d{2,}|任务见第|私密备注/);
    }
    await act('custom');await p.fill('#shareStart','2027-02-01');await checkIsolated();await esc();
    await p.click('#filter');await act('unfinished');await open();await checkIsolated();await esc();

    // 固定的单日子任务在前，跳过无安排的日期段后，互引使用实际导出的页码。
    await load([node('定金','p0',0,{parent:'开幕',follow:false}),node('开幕','p0',54,{b:start+56})],
      projects.slice(0,1),{start,span:60,months:0});
    await open();
    const early=await sheets();
    assert.equal(early.length,2);
    assert.match(early[0],/定金.*固定.*主任务 T01.*见第 2 页/);
    assert.match(early[1],/T01.*开幕.*子任务见第 1 页/);
    await esc();

    // 同日第 25 项在续页，前页要为互引文字、续页标记和完成勾留出空间。
    const crowded=parallel.map(o=>({...o,a:start-1,b:start,title:'甲',status:'已完成'}));
    crowded.push(...Array.from({length:19},(_,i)=>node('点'+i,'p0',0)),
      node('交接','p0',0,{parent:'t00',follow:false}));
    await load(crowded,five);await open();await act('custom');await p.fill('#shareEnd','2026-12-28');
    const sameDay=await sheets();
    assert.match(sameDay[0],new RegExp('T01.*续 · 甲.*子任务见第 '+sameDay.length+' 页'));
    assert.match(sameDay.at(-1),/交接.*固定.*主任务 T01.*见第 1 页/);
    await esc();

    await load(items);
    await p.evaluate(()=>{
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(...args){
        return this.id==='shareCanvas'?null:get.apply(this,args);
      };
    });
    await open();await invalid(/绘制预览失败/);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过导出项目选择、密集长名称、跨页关联、排除项隔离、PNG 和 PDF 逐页一致性检查');
  } finally {await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(e=>{console.error(e);process.exitCode=1});

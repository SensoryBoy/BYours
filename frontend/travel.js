'use strict';

const collection = byId('collection');
const panelBody = byId('collection-body');
const journalLayout = document.querySelector('main.layout');
let panel = 'map';
let mapYear = currentYear;
let mapMonth = '';
let traveler = '';
let activeCity = '';
let visitId = '';
let archiveFilter = '';
let playback;
const demoTrips = [
  ['北京','西安','03-05','03-09',['xm'],'高铁'],
  ['上海','武汉','04-11','04-13',['ay'],'高铁'],
  ['西安','成都','09-06','09-09',['xm'],'飞机'],
  ['成都','广州','10-18','10-21',['xm'],'飞机'],
  ['武汉','广州','10-18','10-21',['ay'],'飞机'],
  ['广州','上海','12-05','12-09',['xm','ay'],'高铁']
].map(([from,to,start,end,memberIds,mode],i)=>({
  id:'demo-'+i,authorId:memberIds[0],memberIds,from,to,start:currentYear+'-'+start,
  end:currentYear+'-'+end,mode,note:'',assets:[]
}));

function leaveCollection() {
  closePromises();
  clearInterval(playback);
  collection.hidden = true;
  journalLayout.hidden = false;
  panelBody.replaceChildren();
  byId('discover').removeAttribute('aria-current');
}
for (const id of ['shared','private','received']) byId(id).addEventListener('click',leaveCollection,true);
function viewContext(){
  return {
    user:state.user, entries:state.user ? state.entries : examples,
    members:state.user ? state.members : demoMembers, trips:state.user ? state.trips : demoTrips, links:links(),
    write:date=>openEditor(undefined,date),
    async openEntry(entry){
      if(entry.scope==='private'&&entry.authorId!==state.user.id){
        try{
          const fresh=await api('state');
          if(fresh.user?.id!==state.user.id)return location.reload();
          state=fresh;
          entry=fresh.entries.find(item=>item.id===entry.id);
          if(!entry){
            selectPanel(panel);
            alert('这篇日记已不可见。');
            return;
          }
        }catch{alert('无法确认阅读权限，请联网重试。');return;}
      }
      leaveCollection();
      scope=entry.scope==='shared'?'shared':entry.authorId===state.user.id?'private':'received';
      year=entry.date.slice(0,4);
      selectedId=entry.id;
      redraw();
      renderedEntries.get(entry.id)?.scrollIntoView({inline:'center',block:'nearest'});
      openEntry(entry.id,true);
    },
    openTrip(trip){
      mapYear=trip.start.slice(0,4);
      mapMonth=traveler=archiveFilter='';
      activeCity=trip.to;
      visitId=trip.id;
      selectPanel('map');
      byId('city-folder')?.scrollIntoView({block:'nearest'});
    },
    upload:uploadAssets,removeAsset:async asset=>{
      await api('assets/'+asset.id,'DELETE');
      await refreshCollection();
    },refresh:refreshCollection
  };
}
function selectPanel(name){
  closePromises();
  clearInterval(playback);
  panel=name;
  collection.hidden=false;
  showConversation(null);
  journalLayout.hidden=true;
  byId(scope).removeAttribute('aria-current');
  byId('discover').setAttribute('aria-current','page');
  for(const button of byId('collection-tabs').children)button.setAttribute('aria-pressed',String(button.dataset.panel===name));
  panelBody.replaceChildren();
  ({map:renderMap,album:renderAlbum,calendar:renderCalendar,search:renderSearch})[name](panelBody,viewContext());
}
async function refreshCollection(){
  if(state.user){
    const fresh=await api('state');
    if(fresh.user?.id!==state.user.id) return location.reload();
    state=fresh;
  }
  if(collection.hidden)redraw();
  else selectPanel(panel);
}
byId('discover').addEventListener('click',async()=>{
  try{
    if(state.user) await refreshCollection();
    selectPanel(panel);
  } catch(error){inform(error.message);}
});
for(const button of byId('collection-tabs').children)button.onclick=()=>selectPanel(button.dataset.panel);

document.addEventListener('visibilitychange',async()=>{
  if(document.hidden||collection.hidden||!state.user)return;
  const readers=state.entries.filter(e=>e.scope==='private'&&e.authorId!==state.user.id);
  if(!readers.length)return;
  try{
    const fresh=await api('state');
    if(fresh.user?.id!==state.user.id)return location.reload();
    if(!readers.some(e=>!fresh.entries.some(item=>item.id===e.id)))return;
    state=fresh;
  }catch{
    state.entries=state.entries.filter(e=>!readers.includes(e));
  }
  if(!promiseTabs.hidden)return;
  document.querySelector('.album-viewer[open]')?.close();
  if(!collection.hidden)selectPanel(panel);
  else redraw();
});

function updateCoverPicker(){
  const files=byId('more-files').files;
  const picker=byId('pick-cover');
  byId('cover-label').hidden=byId('seal').checked||!files.length;
  picker.replaceChildren(new Option('保留上方封面',''));
  const cloud=byId('entry-form').elements.scope.value==='shared'?state.driveConnected:state.r2Enabled;
  Array.from(files).forEach((file,i)=>{
    if(cloud||file.type.startsWith('image/'))picker.add(new Option(file.name,i));
  });
  if(picker.options.length===1)byId('cover-label').hidden=true;
  if(!editing?.photo && !byId('entry-form').elements.photo.files.length && files.length && files[0].type.startsWith('image/'))picker.value='0';
}
byId('more-files').onchange=updateCoverPicker;
byId('entry-form').elements.photo.onchange=updateCoverPicker;

async function uploadAssets(target,files){
  const trip=Boolean(target.memberIds);
  const visibility=trip?'shared':target.scope;
  const cloud=visibility==='shared'?state.driveConnected:state.r2Enabled;
  let saved=0;
  try{
    for(const file of Array.from(files)){
      let url;
      if(!cloud && file.type.startsWith('video/')){
        if(file.size>1310720)throw new Error('未连接媒体存储，单段视频限 1.25 MB。');
        url=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result);
          reader.onerror=()=>reject(reader.error);
          reader.readAsDataURL(file);
        });
      }else url=await attachment(file,visibility);
      await api('assets','POST',{[trip?'tripId':'entryId']:target.id,url,mime:file.type});
      saved++;
    }
  }catch(error){
    if(saved)await refreshCollection();
    throw new Error('已添加 '+saved+' 个附件。'+error.message);
  }
  await refreshCollection();
}
function galleryStrip(root,items,ctx){
  items.forEach((item,i)=>{
    const button=element('button','asset-cell');
    button.setAttribute('aria-label','查看第 '+(i+1)+' 个附件');
    button.append(galleryThumb(item));
    button.onclick=()=>showGallery(items,i,ctx);
    root.append(button);
  });
}
function showExtraPhotos(entry){
  const root=byId('extra-photos');
  root.replaceChildren();
  if(entry?.assets?.length&&!isLocked(entry))galleryStrip(root,entry.assets.map(asset=>({entry,asset})),viewContext());
}

const routeModes=['飞机','高铁','自驾','汽车','其他'];
function tripForm(ctx,trip){
  if(!ctx.user)return accountDialog('login');
  const dialog=element('dialog','trip-editor');
  dialog.innerHTML=`<form>
    <h2>${trip?'编辑行程':'添加行程'}</h2>
    <p class="hint">行程与上传的影像对本手册全部成员可见。只有创建者可以修改。</p>
    <div class="form-row"><label>出发地<input name="from" placeholder="输入城市名" list="city-index" required></label>
      <label>目的地<input name="to" placeholder="输入城市名" list="city-index" required></label></div>
    <datalist id="city-index"></datalist>
    <div class="form-row"><label>出发日期<input name="start" type="date" required></label><label>结束日期<input name="end" type="date" required></label></div>
    <label>交通方式<select name="mode"></select></label>
    <fieldset><legend>同行人</legend><div class="travelers"></div></fieldset>
    <label>旅行手记<textarea name="note" rows="3" maxlength="2000" placeholder="沿途的小事…"></textarea></label>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions"><button type="button" class="remove-trip">删除行程</button><button type="button" class="cancel-trip">取消</button><button class="primary" type="submit">保存行程</button></div></form>`;
  document.body.append(dialog);
  const form=dialog.querySelector('form'), fields=form.elements;
  for(const name of Object.keys(atlasCities))byId('city-index').append(new Option(name,name));
  for(const mode of routeModes)fields.mode.add(new Option(mode,mode));
  fields.start.value=fields.end.value=currentDate();
  fields.start.onchange=()=>{if(fields.end.value<fields.start.value)fields.end.value=fields.start.value;};
  if(trip)for(const key of ['from','to','mode','note','start','end'])fields[key].value=trip[key];
  for(const person of ctx.members){
    const label=element('label'),box=element('input');
    box.type='checkbox';box.value=person.id;
    box.disabled=person.id===ctx.user.id;
    box.checked=box.disabled||Boolean(trip?.memberIds.includes(person.id));
    label.append(box,person.name);
    dialog.querySelector('.travelers').append(label);
  }
  dialog.onclose=()=>dialog.remove();
  dialog.oncancel=e=>{if(form.inert)e.preventDefault();};
  dialog.querySelector('.cancel-trip').onclick=()=>dialog.close();
  const remove=dialog.querySelector('.remove-trip');
  remove.hidden=!trip;
  remove.onclick=()=>{
    if(!confirm('删除此行程及行程里上传的照片和视频？关联的日记会保留。'))return;
    formAction(form,async()=>{
      await api('trips/'+trip.id,'DELETE');
      activeCity=visitId='';
      await refreshCollection();
      dialog.close();
    });
  };
  form.onsubmit=e=>{
    e.preventDefault();
    formAction(form,async()=>{
      const body=Object.fromEntries(new FormData(form));
      for(const key of ['from','to']){
        const name=body[key].trim().replace(/市$/,'');
        if(!Object.hasOwn(atlasCities,name))throw new Error('请从城市列表选择地点。');
        body[key]=name;
      }
      if(body.from===body.to)throw new Error('请填写不同的出发地和目的地。');
      if(body.start>body.end)throw new Error('结束日期不能早于出发日期。');
      body.memberIds=Array.from(form.querySelectorAll('input:checked'),x=>x.value);
      body.id=trip?.id;
      const result=await api('trips','POST',body);
      mapYear=body.start.slice(0,4);
      mapMonth=traveler=archiveFilter='';
      activeCity=body.to;visitId=result.id;
      await refreshCollection();
      dialog.close();
    });
  };
  dialog.showModal();
}

function renderMap(root,ctx){
  root.innerHTML=`<div class="travel-layout">
  <section class="travel-main">
    <div class="travel-heading"><h1>我们的足迹</h1><select id="trip-year" aria-label="行程年份"></select>
    <div id="legend"></div><button class="primary" id="add-trip">＋ 添加行程</button></div>
    <div id="atlas-frame">
      <svg id="atlas" viewBox="0 0 940 680" aria-label="中国旅行足迹示意图">
        <defs>
          <filter id="paper-noise" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".36" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>
          <linearGradient id="land" x2=".6" y2="1"><stop stop-color="#fdf7e7"/><stop offset="1" stop-color="#f5ead6"/></linearGradient>
          <linearGradient id="duo"><stop offset="50%" stop-color="#cb6384"/><stop offset="50%" stop-color="#839561"/></linearGradient>
          <radialGradient id="glint" cx="32%" cy="24%" r="75%"><stop stop-color="white" stop-opacity=".86"/><stop offset=".5" stop-color="white" stop-opacity=".09"/><stop offset="1" stop-color="#482422" stop-opacity=".22"/></radialGradient>
          <g id="country"></g>
        </defs>
        <use href="#country"/>
        <svg x="820" y="493" width="110" height="175" viewBox="455 552 238 375" overflow="hidden"><rect x="455" y="552" width="238" height="375" fill="#cee1e2"/><use href="#country"/></svg>
        <rect x="820" y="493" width="110" height="175" stroke="#ab9f88" fill="none"/>
        <rect width="940" height="680" filter="url(#paper-noise)" opacity=".18" pointer-events="none"/>
        <g id="routes"></g><g id="pins"></g>
      </svg>
      <div class="zoom-tools"><button aria-label="放大">＋</button><button aria-label="缩小">−</button><button aria-label="复位">⌂</button></div>
      <a class="map-credit" href="https://datav.aliyun.com/portal/school/atlas/area_selector" rel="noreferrer" target="_blank">示意图 · DataV</a>
    </div>
    <div id="months"></div><div class="trip-stats"><span></span><span></span><span></span><button id="play">▷ 行程回放</button></div>
  </section><aside id="city-folder"></aside></div>`;
  const svg=byId('atlas'), routes=byId('routes'), pins=byId('pins');
  const colors=['#cd547e','#718b55','#667faf','#b87338','#9766ac'];
  const color=id=>colors[ctx.members.findIndex(m=>m.id===id)%colors.length];
  const trips=[...ctx.trips].sort((a,b)=>a.start.localeCompare(b.start));
  const years=new Set([currentYear]);
  for(const t of trips){
    for(let y=Number(t.start.slice(0,4));y<=Number(t.end.slice(0,4));y++)years.add(String(y).padStart(4,'0'));
  }
  if(!years.has(mapYear))mapYear=currentYear;
  for(const y of [...years].sort().reverse())byId('trip-year').add(new Option(y+' 年',y,false,y===mapYear));
  byId('trip-year').onchange=e=>{mapYear=e.target.value;mapMonth='';repaint();};
  byId('add-trip').onclick=()=>tripForm(ctx);
  if(!ctx.members.some(m=>m.id===traveler)&&traveler!=='both')traveler='';
  for(const m of [...ctx.members,{id:'both',name:'一起去过'}]){
    const btn=element('button','',m.name);
    const dot=element('i');dot.style.background=m.id==='both'?'linear-gradient(90deg,#cd547e 50%,#718b55 50%)':color(m.id);
    btn.prepend(dot);btn.dataset.member=m.id;
    btn.onclick=()=>{traveler=traveler===m.id?'':m.id;repaint();};
    byId('legend').append(btn);
  }
  function shape(parent,tag,attrs){
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
    parent.append(node);return node;
  }
  for(const path of atlasRegions)shape(byId('country'),'path',{d:path,fill:'url(#land)',stroke:'#cdbb9e','stroke-width':.85,'fill-rule':'evenodd'});
  function position(name){
    const [x,y]=atlasCities[name];
    return [(x-72)*14.5,(55-y)*17.5];
  }
  function km(t){
    const [x,y]=atlasCities[t.from], [a,b]=atlasCities[t.to],r=Math.PI/180;
    return 12742*Math.asin(Math.sqrt(Math.sin((y-b)*r/2)**2+Math.cos(y*r)*Math.cos(b*r)*Math.sin((x-a)*r/2)**2));
  }
  let scale=1,ox=0,oy=0,dragStart;
  function adjust(z,x=470,y=340){
    const next=Math.max(1,Math.min(8,z));
    ox=Math.min(940-940/next,Math.max(0,ox+x/scale-x/next));
    oy=Math.min(680-680/next,Math.max(0,oy+y/scale-y/next));
    scale=next;
    svg.setAttribute('viewBox',[ox,oy,940/scale,680/scale].join(' '));
    svg.style.touchAction=scale===1?'pan-y':'none';
  }
  root.querySelectorAll('.zoom-tools button').forEach((btn,i)=>btn.onclick=()=>adjust([scale*1.6,scale/1.6,1][i]));
  svg.onwheel=e=>{
    e.preventDefault();const box=svg.getBoundingClientRect();
    adjust(scale*(e.deltaY<0?1.2:1/1.2),(e.clientX-box.left)*940/box.width,(e.clientY-box.top)*680/box.height);
  };
  svg.onpointerdown=e=>{
    if(scale<=1||e.target.closest('.map-pin'))return;
    svg.setPointerCapture(e.pointerId);
    dragStart={x:e.clientX,y:e.clientY,ox,oy};
  };
  svg.onpointermove=e=>{
    if(!dragStart)return;
    const ratio=940/svg.getBoundingClientRect().width/scale;
    ox=dragStart.ox+(dragStart.x-e.clientX)*ratio;
    oy=dragStart.oy+(dragStart.y-e.clientY)*ratio;
    adjust(scale);
  };
  svg.onpointercancel=svg.onpointerup=()=>{dragStart=null;};
  let visible=[],together=new Set();
  function route(t,animate){
    if(!Object.hasOwn(atlasCities,t.from)||!Object.hasOwn(atlasCities,t.to))return;
    const [x,y]=position(t.from),[u,v]=position(t.to);
    const hue=t.memberIds.length>1?'#9c657d':color(t.memberIds[0]);
    const d='M'+x+' '+y+' Q'+((x+u)/2+(v-y)*.18)+' '+((y+v)/2-(u-x)*.18)+' '+u+' '+v;
    const line=shape(routes,'path',{d,fill:'none',stroke:hue,'stroke-width':3,'stroke-dasharray':'9 7','stroke-linecap':'round'});
    const len=line.getTotalLength(),mid=line.getPointAtLength(len*.52);
    const icon=shape(routes,'text',{'font-size':25,'text-anchor':'middle','dominant-baseline':'central',fill:hue,stroke:'#fff9ef','stroke-width':3,'paint-order':'stroke'});
    icon.textContent=t.mode==='飞机'?'✈':'➤';
    if(animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const motion=shape(icon,'animateMotion',{path:d,dur:'1.3s',rotate:'auto',fill:'freeze',begin:'indefinite'});
      motion.beginElement();
    }else icon.setAttribute('transform','translate('+mid.x+' '+mid.y+') rotate('+Math.atan2(v-y,u-x)*180/Math.PI+')');
  }
  function draw(list,animate=false){
    routes.replaceChildren();pins.replaceChildren();
    const seen=new Map();
    for(const t of list){
      route(t,animate&&t===list.at(-1));
      for(const city of [t.from,t.to])seen.set(city,t);
    }
    if(seen.has(activeCity)){const item=seen.get(activeCity);seen.delete(activeCity);seen.set(activeCity,item);}
    for(const [city,t] of seen){
      if(!Object.hasOwn(atlasCities,city))continue;
      const [x,y]=position(city);
      const dual=list.some(r=>r.to===city&&together.has(r.id));
      const pin=shape(pins,'g',{class:'map-pin',tabindex:0,role:'button','aria-label':city,transform:'translate('+x+' '+y+')'});
      if(city===activeCity)shape(pin,'circle',{r:14,fill:'#fffb',stroke:'#c8798e','stroke-width':2});
      shape(pin,'path',{d:'M0 0L7 -30',stroke:'#99703d','stroke-width':4,'stroke-linecap':'round'});
      for(const fill of [dual?'url(#duo)':color(t.memberIds[0]),'url(#glint)'])shape(pin,'circle',{cx:8,cy:-31,r:dual?19:14,fill});
      if(dual)shape(pin,'text',{x:8,y:-24,'text-anchor':'middle',fill:'white','font-size':20}).textContent='♥';
      shape(pin,'text',{x:x>806?-15:27,y:-12,'text-anchor':x>806?'end':'start',class:'pin-label'}).textContent=city;
      if(city===activeCity&&x<780&&y>150&&innerWidth>=830){
        const cover=ctx.entries.find(e=>e.scope==='shared'&&(e.photo||e.crop)&&!e.photoMime?.startsWith('video/')&&list.some(r=>r.to===city&&r.memberIds.includes(e.authorId)&&e.date>=r.start&&e.date<=r.end));
        if(cover){
          const paper=shape(pin,'foreignObject',{x:38,y:2,width:88,height:70,transform:'rotate(8)'});
          const snap=element('div','map-snap photo-art');photoArt(snap,cover);paper.append(snap);
        }
      }
      pin.onclick=()=>{stop();activeCity=city;visitId=archiveFilter='';draw(visible);folder();if(innerWidth<830)byId('city-folder').scrollIntoView({block:'start'});};
      pin.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pin.onclick();}};
    }
  }
  function folder(){
    const box=byId('city-folder');
    box.replaceChildren(element('div','folder-tab','城市档案'));
    if(!visible.length){
      box.append(element('h2','','下一站，去哪儿？'),element('p','','暂无匹配的行程。选择其他月份，或添加一段新的旅程。'));
      return;
    }
    const visits=visible.filter(t=>t.from===activeCity||t.to===activeCity);
    const trip=visits.find(t=>t.id===visitId)||visits.filter(t=>t.to===activeCity).at(-1)||visits.at(-1)||visible.at(-1);
    if(!visits.length)activeCity=trip.to;
    visitId=trip.id;
    box.append(element('h2','',activeCity));
    const select=element('select');select.id='visits';select.setAttribute('aria-label','查看历次行程');
    for(const t of [...visible].reverse())select.add(new Option(t.start+'  '+t.from+' → '+t.to,t.id,false,t===trip));
    select.onchange=()=>{
      const t=visible.find(t=>t.id===select.value);
      visitId=t.id;activeCity=t.to;archiveFilter='';stop();draw(visible);folder();
    };
    box.append(select);
    if(visits.length>1){
      const history=element('div','visit-history');
      history.append(element('span','','本站记录'));
      for(const t of visits){
        const button=element('button','',t.start.slice(5)+' · '+t.from+' → '+t.to);
        button.setAttribute('aria-pressed',String(trip.id===t.id));
        button.onclick=()=>{stop();visitId=t.id;archiveFilter='';draw(visible);folder();};
        history.append(button);
      }
      box.append(history);
    }
    const peers=visible.filter(other=>other.to===activeCity&&other.start<=trip.end&&other.end>=trip.start);
    const attendees=new Set([trip,...peers].flatMap(other=>other.memberIds));
    const people=ctx.members.filter(m=>attendees.has(m.id)).map(m=>m.name);
    box.append(element('p','visit-meta',trip.start+' 至 '+trip.end+' · '+trip.mode+' · '+people.join('、')));
    if(trip.note)box.append(element('p','visit-note',trip.note));
    const owned=ctx.user?.id===trip.authorId;
    if(owned){
      const actions=element('div','folder-actions');
      const edit=element('button','','编辑行程');edit.onclick=()=>tripForm(ctx,trip);
      actions.append(edit);box.append(actions);
    }
    const related=ctx.entries.filter(e=>!isLocked(e)&&e.date>=trip.start&&e.date<=trip.end&&[trip,...peers].some(t=>t.memberIds.includes(e.authorId)&&t.start<=e.date&&t.end>=e.date));
    const items=trip.assets.map(asset=>({trip,asset}));
    for(const entry of related.filter(e=>e.scope==='shared')){
      if(entry.photo||entry.crop)items.push({entry,asset:null});
      for(const asset of entry.assets||[])items.push({entry,asset});
    }
    const kind=i=>(i.asset?.mime||i.entry?.photoMime||'').startsWith('video/')?'视频':'照片';
    const tabs=element('div','folder-tabs');
    for(const name of ['照片','视频']){
      const button=element('button','',name+'  '+items.filter(i=>kind(i)===name).length);
      button.setAttribute('aria-pressed',String(archiveFilter===name));
      button.onclick=()=>{archiveFilter=archiveFilter===name?'':name;folder();};
      tabs.append(button);
    }
    box.append(tabs);
    const grid=element('div','folder-grid');
    galleryStrip(grid,items.filter(i=>!archiveFilter||kind(i)===archiveFilter),ctx);
    box.append(grid);
    if(!grid.childElementCount)box.append(element('p','hint','这里还没有'+(archiveFilter||'照片或视频')+'。'));
    if(owned){
      const label=element('label','folder-upload','＋ 上传照片或视频');
      const input=element('input');input.type='file';input.multiple=true;input.hidden=true;input.accept=byId('more-files').accept;
      const msg=element('p','folder-error');msg.role='status';
      input.onchange=async()=>{
        if(!input.files.length)return;
        input.disabled=true;msg.textContent='正在保存到共享行程…';archiveFilter='';
        try{await ctx.upload(trip,input.files);}
        catch(error){(byId('city-folder').querySelector('.folder-error')||msg).textContent=error.message;input.disabled=false;}
      };
      label.append(input);box.append(label,msg);
    }
    for(const entry of related){
      const open=element('button','related-story',(entry.scope==='private'?'私密 · ':'')+entry.title+' →');
      open.onclick=()=>ctx.openEntry(entry);
      box.append(open);
    }
  }

  const play=byId('play');
  function stop(){
    clearInterval(playback);playback=null;play.textContent='▷ 行程回放';
  }
  play.onclick=()=>{
    if(playback){stop();draw(visible);return;}
    play.textContent='停止回放';
    adjust(1);
    let i=0;
    function tick(){
      if(i>=visible.length){stop();return;}
      const t=visible[i++];
      activeCity=t.to;visitId=t.id;archiveFilter='';
      draw(visible.slice(0,i),true);folder();
    }
    tick();playback=setInterval(tick,1900);
  };
  function repaint(){
    stop();
    const inMonth=(t,p)=>t.start.slice(0,p.length)<=p&&t.end.slice(0,p.length)>=p;
    const annual=trips.filter(t=>inMonth(t,mapYear));
    const groups=new Map();
    together=new Set();
    for(const t of annual){
      if(t.memberIds.length>1){together.add(t.id);groups.set(t.to+t.start,[t]);}
      for(const b of annual){
        if(b.authorId!==t.authorId&&b.to===t.to&&b.start<=t.end&&b.end>=t.start){
          together.add(t.id);groups.set(t.to+(b.start>t.start?b.start:t.start),[t,b]);
        }
      }
    }
    const filtered=annual.filter(t=>!traveler||(traveler==='both'?together.has(t.id):t.memberIds.includes(traveler)));
    visible=filtered.filter(t=>inMonth(t,mapYear+mapMonth));
    if(!visible.some(t=>t.from===activeCity||t.to===activeCity)){
      const focus=visible.filter(t=>together.has(t.id)).at(-1)||visible.at(-1);
      activeCity=focus?.to||'';visitId=focus?.id||'';
    }
    const cities=new Set(visible.flatMap(t=>[t.from,t.to]));
    const length=visible.filter(t=>Object.hasOwn(atlasCities,t.from)&&Object.hasOwn(atlasCities,t.to)).reduce((a,t)=>a+km(t),0);
    const stats=root.querySelectorAll('.trip-stats span');
    stats[0].textContent=cities.size+' 座城市';
    stats[1].textContent='直线约 '+Math.round(length).toLocaleString()+' km';
    stats[2].textContent=Array.from(groups.values()).filter(group=>group.some(t=>visible.includes(t))).length+' 次同行';
    play.disabled=!visible.length;
    for(const btn of byId('legend').children)btn.setAttribute('aria-pressed',String(btn.dataset.member===traveler));
    byId('months').replaceChildren();
    for(let n=0;n<=12;n++){
      const key=n?'-'+String(n).padStart(2,'0'):'';
      const btn=element('button',n&&filtered.some(t=>inMonth(t,mapYear+key))?'has-trip':'',n?n+'月':'全年');
      btn.setAttribute('aria-pressed',String(mapMonth===key));
      btn.onclick=()=>{mapMonth=key;visitId=archiveFilter='';repaint();};
      byId('months').append(btn);
    }
    draw(visible);folder();
  }
  if(!ctx.user&&!activeCity){activeCity='广州';visitId='demo-3';}
  repaint();
}

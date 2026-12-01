(function(){
"use strict";
const client=window.BIOSTUDY_CLIENT||null;
const $=id=>document.getElementById(id);
const COURSES=[
 {id:"1",name:"Principle of Bacteriology"},
 {id:"2",name:"Principle of Genetics"},
 {id:"3",name:"Cell Biology"},
 {id:"4",name:"Chordates"},
 {id:"5",name:"Phycology"},
 {id:"6",name:"Ecology and Environment"}
];
const LOCAL_PROGRESS="biostudy-progress-v1";
const LOCAL_ATTEMPTS="biostudy-attempts-v1";
let activeUser=null,progressRows=[],attemptRows=[],activeResource=null,activePdfUrl="";
let lessonObserver=null,lessonObserverKey="",lessonSeen=new Set(),lessonSaveTimer=null,lessonPercent=0;
let examTimer=null,examStartedAt=0,examAttemptSaved=false,wasExamActive=false,practiceQuestions=[],practiceStartedAt=0;
const reducedMotion=()=>window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const esc=value=>String(value==null?"":value).replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const norm=value=>String(value||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"");
const courseName=id=>(COURSES.find(c=>c.id===String(id))||{}).name||"General";
const keyOf=(c,s,t,i)=>[c,s,t,i].map(String).join("|");
function toast(text){
 let el=$("studyToast");
 if(!el){el=document.createElement("div");el.id="studyToast";el.className="study-toast";el.setAttribute("role","status");document.body.appendChild(el);}
 el.textContent=text;el.classList.add("show");
 clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove("show"),2600);
}
function getLocalProgress(){try{const v=JSON.parse(localStorage.getItem(LOCAL_PROGRESS)||"[]");return Array.isArray(v)?v:[];}catch(_){return [];}}
function setLocalProgress(rows){try{localStorage.setItem(LOCAL_PROGRESS,JSON.stringify(rows));}catch(_){}}
function getLocalAttempts(){try{const v=JSON.parse(localStorage.getItem(LOCAL_ATTEMPTS)||"[]");return Array.isArray(v)?v:[];}catch(_){return [];}}
function setLocalAttempts(rows){try{localStorage.setItem(LOCAL_ATTEMPTS,JSON.stringify(rows));}catch(_){}}
function progressFor(c,s,t,i){return progressRows.find(r=>keyOf(r.course_id,r.section,r.item_type,r.item_id)===keyOf(c,s,t,i))||null;}
function mergeProgressMemory(row){
 const key=keyOf(row.course_id,row.section,row.item_type,row.item_id);
 const pidx=progressRows.findIndex(r=>keyOf(r.course_id,r.section,r.item_type,r.item_id)===key);
 if(pidx>=0)progressRows[pidx]={...progressRows[pidx],...row};else progressRows.push(row);
}
function upsertLocalProgress(row){
 const rows=getLocalProgress(),key=keyOf(row.course_id,row.section,row.item_type,row.item_id),idx=rows.findIndex(r=>keyOf(r.course_id,r.section,r.item_type,r.item_id)===key);
 if(idx>=0)rows[idx]={...rows[idx],...row};else rows.push(row);
 setLocalProgress(rows);
 mergeProgressMemory(row);
}
async function saveProgress(data){
 const now=new Date().toISOString();
 const row={user_id:activeUser?.id||null,course_id:String(data.course_id),section:String(data.section||"General"),item_type:data.item_type,item_id:String(data.item_id),progress_percent:Math.max(0,Math.min(100,Number(data.progress_percent)||0)),last_position:Math.max(0,Number(data.last_position)||0),completed:Boolean(data.completed),completed_at:data.completed?now:(data.completed_at||null),updated_at:now};
 if(client&&activeUser){
  mergeProgressMemory(row);
  const {error}=await client.from("study_progress").upsert(row,{onConflict:"user_id,course_id,section,item_type,item_id"});
  if(error){console.warn("BioStudy progress sync:",error.message);toast("Cloud progress could not sync. Please retry when connected.");}
 }else upsertLocalProgress(row);
 renderDashboard();
 return row;
}
async function migrateLocalProgress(){
 if(!client||!activeUser)return;
 const pending=getLocalProgress();if(!pending.length)return;
 const payload=pending.map(r=>({...r,user_id:activeUser.id}));
 const {error}=await client.from("study_progress").upsert(payload,{onConflict:"user_id,course_id,section,item_type,item_id"});
 if(!error){setLocalProgress([]);toast("Your device progress was synced to your account.");}
 else console.warn("Progress migration:",error.message);
}
async function loadLearningData(){
 if(client&&activeUser){
  const [p,a]=await Promise.all([
   client.from("study_progress").select("*").order("updated_at",{ascending:false}),
   client.from("exam_attempts").select("*").order("created_at",{ascending:false}).limit(30)
  ]);
  if(!p.error)progressRows=p.data||[];
  else progressRows=getLocalProgress().filter(r=>!r.user_id||r.user_id===activeUser.id);
  if(!a.error)attemptRows=a.data||[];
  else attemptRows=getLocalAttempts().filter(r=>!r.user_id||r.user_id===activeUser.id);
 }else{
  progressRows=getLocalProgress();
  attemptRows=getLocalAttempts();
 }
 renderDashboard();
}
function saveLocalAttempt(row){
 const rows=getLocalAttempts();rows.unshift(row);setLocalAttempts(rows.slice(0,30));attemptRows=rows;
}
async function saveAttempt(stats){
 const data={user_id:activeUser?.id||null,course_id:String(stats.course_id||"6"),exam_id:String(stats.exam_id||"ecology-lab-40"),correct_count:Number(stats.correct_count)||0,objective_total:Number(stats.objective_total)||0,answered_count:Number(stats.answered_count)||0,question_total:Number(stats.question_total)||0,score_percent:Number(stats.score_percent)||0,duration_seconds:Number(stats.duration_seconds)||0};
 if(client&&activeUser){
  const {data:created,error}=await client.from("exam_attempts").insert({...data,user_id:activeUser.id}).select().single();
  if(error){console.warn("Exam history sync:",error.message);attemptRows.unshift({...data,created_at:new Date().toISOString()});toast("Result is visible in this session; cloud history sync failed.");}
  else attemptRows.unshift(created);
 }else saveLocalAttempt({...data,created_at:new Date().toISOString()});
 renderDashboard();
}
function renderDashboard(){
 const root=$("studyOverview");if(!root)return;
 const done=progressRows.filter(r=>r.completed).length;
 const active=progressRows.filter(r=>!r.completed&&Number(r.progress_percent)>0).length;
 const best=attemptRows.reduce((m,r)=>Math.max(m,Number(r.score_percent)||0),0);
 const avg=attemptRows.length?attemptRows.reduce((n,r)=>n+(Number(r.score_percent)||0),0)/attemptRows.length:0;
 let html='<div class="study-overview-head"><div><div class="study-overview-kicker">PERSONAL LEARNING ANALYTICS</div><h2>Your study progress</h2><p class="study-overview-sub">Completed materials, learning activity and exam performance.</p></div><span class="study-mini-badge">'+(activeUser?"SYNCED ACCOUNT":"THIS DEVICE")+'</span></div>';
 if(!activeUser)html+='<div class="study-signin-prompt">Sign in to keep progress and exam history synchronized across your devices. <button type="button" id="studySignIn">Sign in</button></div>';
 html+='<div class="study-stat-grid"><div class="study-stat"><strong>'+done+'</strong><span>COMPLETED ITEMS</span></div><div class="study-stat"><strong>'+active+'</strong><span>IN PROGRESS</span></div><div class="study-stat"><strong>'+attemptRows.length+'</strong><span>EXAM ATTEMPTS</span></div><div class="study-stat"><strong>'+(attemptRows.length?Math.round(best)+'%':'—')+'</strong><span>BEST EXAM SCORE</span></div></div>';
 html+='<div class="study-course-progress">';
 COURSES.forEach(c=>{
  const rows=progressRows.filter(r=>String(r.course_id)===c.id);
  const completed=rows.filter(r=>r.completed).length;
  const percent=rows.length?Math.round(completed/rows.length*100):0;
  html+='<div class="study-course-row"><strong>'+esc(c.name)+'</strong><small>'+completed+'/'+rows.length+' complete</small><div class="study-progress-track"><span style="width:'+percent+'%"></span></div></div>';
 });
 html+='</div>';
 if(attemptRows.length){
  html+='<div class="study-recent"><div class="study-recent-title">Recent exam history · average '+Math.round(avg)+'%</div>';
  attemptRows.slice(0,4).forEach(a=>{
   const label=a.exam_id==="ecology-lab-40"?"Comprehensive Ecology Lab Exam":a.exam_id.startsWith("question-bank-")?"Question bank practice":a.exam_id;
   const when=a.created_at?new Date(a.created_at).toLocaleDateString():"";
   html+='<div class="study-recent-item"><span>'+esc(label)+' · '+esc(when)+'</span><strong>'+Math.round(Number(a.score_percent)||0)+'%</strong></div>';
  });
  html+='</div>';
 }else html+='<p class="study-overview-sub" style="margin-top:13px">Your exam history will appear here after your first submitted test.</p>';
 root.innerHTML=html;
 const signIn=$("studySignIn");if(signIn)signIn.addEventListener("click",()=>{document.getElementById("accountShortcut")?.click();});
}
function injectDashboard(){
 const stats=document.querySelector("#homeScreen .library-stats");
 if(!stats||$("studyOverview"))return;
 const node=document.createElement("section");node.id="studyOverview";node.className="study-overview";
 stats.insertAdjacentElement("afterend",node);
 renderDashboard();
}
function injectPdfModal(){
 if($("bsPdfModal"))return;
 const node=document.createElement("div");node.id="bsPdfModal";node.className="bs-pdf-modal";node.hidden=true;
 node.innerHTML='<section class="bs-pdf-shell" role="dialog" aria-modal="true" aria-label="PDF reader"><header class="bs-pdf-toolbar"><div class="bs-pdf-heading"><strong id="bsPdfTitle">PDF reader</strong><small id="bsPdfMeta">Private course resource</small></div><a id="bsPdfOpenTab" href="#" target="_blank" rel="noopener noreferrer">New tab ↗</a><a id="bsPdfDownload" href="#" target="_blank" rel="noopener noreferrer" download>Download ↓</a><button type="button" class="bs-pdf-done" id="bsPdfMarkDone">Mark reviewed</button><button type="button" class="bs-pdf-close" id="bsPdfClose" aria-label="Close PDF reader">×</button></header><iframe id="bsPdfFrame" class="bs-pdf-frame" title="Course PDF document" loading="lazy" referrerpolicy="no-referrer"></iframe><div class="bs-pdf-fallback">On iPhone, use “New tab” if the PDF does not display inside this reader.</div></section>';
 document.body.appendChild(node);
 $("bsPdfClose").addEventListener("click",closePdf);
 node.addEventListener("click",e=>{if(e.target===node)closePdf();});
 $("bsPdfMarkDone").addEventListener("click",async()=>{
  if(!activeResource)return;
  await saveProgress({course_id:activeResource.course_id,section:activeResource.section||"General",item_type:"resource",item_id:activeResource.id,progress_percent:100,completed:true});
  $("bsPdfMarkDone").textContent="Reviewed ✓";$("bsPdfMarkDone").classList.add("is-complete");
  refreshResourcePanels();toast("PDF marked as reviewed.");
 });
 document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("bsPdfModal").hidden)closePdf();});
}
function closePdf(){
 const modal=$("bsPdfModal");if(!modal)return;
 modal.hidden=true;$("bsPdfFrame").src="about:blank";
 document.body.style.overflow="";
 activeResource=null;activePdfUrl="";
}
async function openPdfResource(resource){
 if(!resource||!client||!activeUser){toast("Sign in to open private course PDFs.");return;}
 injectPdfModal();
 toast("Preparing secure PDF link…");
 const {data,error}=await client.storage.from("course-resources").createSignedUrl(resource.file_path,3600);
 if(error){toast("PDF could not be opened: "+error.message);return;}
 activeResource=resource;activePdfUrl=data.signedUrl;
 $("bsPdfTitle").textContent=resource.title||"Course PDF";
 $("bsPdfMeta").textContent=courseName(resource.course_id)+" · "+(resource.section||"General")+" · Link valid for 1 hour";
 $("bsPdfOpenTab").href=activePdfUrl;
 $("bsPdfDownload").href=activePdfUrl+(activePdfUrl.includes("?")?"&":"?")+"download";
 const previous=progressFor(resource.course_id,resource.section||"General","resource",resource.id);
 const reviewed=Boolean(previous&&previous.completed);
 $("bsPdfMarkDone").textContent=reviewed?"Reviewed ✓":"Mark reviewed";
 $("bsPdfMarkDone").classList.toggle("is-complete",reviewed);
 $("bsPdfFrame").src=activePdfUrl+"#toolbar=1&navpanes=0&view=FitH";
 $("bsPdfModal").hidden=false;
 document.body.style.overflow="hidden";
 if(!reviewed){
  await saveProgress({course_id:resource.course_id,section:resource.section||"General",item_type:"resource",item_id:resource.id,progress_percent:Math.max(15,Number(previous?.progress_percent)||0),completed:false});
 }
}
function resourceCard(r){
 const p=progressFor(r.course_id,r.section||"General","resource",r.id);
 const done=Boolean(p&&p.completed);
 const card=document.createElement("article");card.className="study-resource-card";
 card.innerHTML='<div class="study-resource-top"><div><div class="study-resource-title">'+esc(r.title)+'</div><div class="study-resource-meta">'+esc(r.description||"PDF learning material")+' · '+esc((r.section||"General"))+'</div></div><span class="study-resource-state">'+(done?"REVIEWED":p?"IN PROGRESS":"PDF")+'</span></div><div class="study-resource-actions"><button class="study-read-btn" type="button">Read PDF ↗</button><button class="study-resource-done" type="button">'+(done?"Completed ✓":"Mark done")+'</button></div>';
 card.querySelector(".study-read-btn").addEventListener("click",()=>openPdfResource(r));
 card.querySelector(".study-resource-done").addEventListener("click",async()=>{
  await saveProgress({course_id:r.course_id,section:r.section||"General",item_type:"resource",item_id:r.id,progress_percent:100,completed:true});
  refreshResourcePanels();toast("Material marked as completed.");
 });
 return card;
}
function contextForVisibleSection(){
 if($("sectionScreen")?.classList.contains("active")){
  const name=$("sectionCourseName")?.textContent||"";
  const course=COURSES.find(c=>c.name.toLowerCase()===name.toLowerCase());
  return course?{course_id:course.id,section:$("sectionName")?.textContent||"Theory",container:$("sectionScreen")}:null;
 }
 if($("labListScreen")?.classList.contains("active"))return {course_id:"6",section:"Lab",container:$("labListScreen")};
 return null;
}
async function renderSectionResources(){
 const ctx=contextForVisibleSection();if(!ctx)return;
 let panel=$("studySectionResources");
 if(!panel){
  panel=document.createElement("section");panel.id="studySectionResources";panel.className="study-section-resources";
 }
 const anchor=ctx.container.id==="sectionScreen"?ctx.container.querySelector(".lesson-head"):ctx.container.querySelector(".lab-list");
 if(anchor&&panel.previousElementSibling!==anchor)anchor.insertAdjacentElement("afterend",panel);
 const empty=ctx.container.querySelector(".empty-state");
 const helper=ctx.container.id==="sectionScreen"?ctx.container.querySelector(".helper-card"):null;
 if(empty)empty.hidden=false;
 if(helper)helper.hidden=false;
 panel.innerHTML='<h2>Course materials</h2><p>Course PDFs are organized by Theory and Lab. Open a PDF in the built-in reader and mark it complete when reviewed.</p><div class="study-resource-list"><div class="study-resource-empty">Loading course materials…</div></div>';
 if(!client||!activeUser){panel.querySelector(".study-resource-list").innerHTML='<div class="study-resource-empty">Sign in to access private course PDFs and synchronize your study progress.</div>';return;}
 const {data,error}=await client.from("course_resources").select("*").eq("course_id",ctx.course_id).in("section",[ctx.section,"General"]).order("created_at",{ascending:false});
 const list=panel.querySelector(".study-resource-list");
 if(error){list.innerHTML='<div class="study-resource-empty">Materials could not be loaded: '+esc(error.message)+'</div>';return;}
 const rows=data||[];
 const count=$("lessonCount");if(count&&ctx.container.id==="sectionScreen")count.textContent=rows.length+" PDF materials";
 if(!rows.length){list.innerHTML='<div class="study-resource-empty">No PDFs have been added to this '+esc(ctx.section)+' section yet. Your administrator can upload them from the Admin workspace.</div>';return;}
 if(empty)empty.hidden=true;
 if(helper)helper.hidden=true;
 list.innerHTML="";
 rows.forEach(r=>list.appendChild(resourceCard(r)));
}
function refreshResourcePanels(){
 if($("studySectionResources")&&!$("studySectionResources").closest(".screen")?.classList.contains("active"))return;
 renderSectionResources();
}
function injectLessonProgress(){
 const reader=$("readerScreen");if(!reader||$("studyLessonProgress"))return;
 const panel=document.createElement("div");panel.id="studyLessonProgress";panel.className="study-lesson-progress";
 panel.innerHTML='<div class="study-lesson-progress-main"><div class="study-lesson-progress-top"><span>LESSON COMPLETION</span><span id="studyLessonPercent">0%</span></div><div class="study-progress-track"><span id="studyLessonBar" style="width:0%"></span></div></div><button type="button" id="studyLessonDone" class="study-complete-btn">Mark lesson complete</button>';
 $("studyToolsAnchor")?.remove();
 $("studyToolsBtn")?.remove();
 const tools=reader.querySelector(".study-tools");
 if(tools)tools.insertAdjacentElement("afterend",panel);
 $("studyLessonDone").addEventListener("click",async()=>{
  const id=lessonObserverKey.split("|").pop();if(!id)return;
  await saveProgress({course_id:"6",section:"Lab",item_type:"lesson",item_id:id,progress_percent:100,last_position:document.querySelectorAll("#slideStack .lesson-slide").length,completed:true});
  lessonPercent=100;renderLessonProgress();toast("Lesson completed and progress synced.");
 });
}
function renderLessonProgress(){
 const p=$("studyLessonPercent"),bar=$("studyLessonBar"),button=$("studyLessonDone");if(!p||!bar||!button)return;
 const done=lessonPercent>=100;
 p.textContent=Math.round(lessonPercent)+"%";bar.style.width=Math.max(0,Math.min(100,lessonPercent))+"%";
 button.textContent=done?"Completed ✓":"Mark lesson complete";button.classList.toggle("is-complete",done);
}
async function setupLessonTracking(){
 if(!$("readerScreen")?.classList.contains("active"))return;
 injectLessonProgress();
 const match=($("readerCrumb")?.textContent||"").match(/LAB\s+([0-9]+)/i);
 const labId=match?match[1].padStart(2,"0"):"";
 const slides=[...document.querySelectorAll("#slideStack .lesson-slide")];
 if(!labId||!slides.length)return;
 const nextKey=keyOf("6","Lab","lesson",labId);
 if(lessonObserver)lessonObserver.disconnect();
 lessonObserverKey=nextKey;lessonSeen=new Set();
 const old=progressFor("6","Lab","lesson",labId);
 lessonPercent=old?Number(old.progress_percent)||0:0;
 renderLessonProgress();
 lessonObserver=new IntersectionObserver(entries=>{
  let changed=false;
  entries.forEach(entry=>{
   if(entry.isIntersecting){
    const index=Number(entry.target.dataset.studyIndex);
    if(!lessonSeen.has(index)){lessonSeen.add(index);changed=true;}
   }
  });
  if(changed){
   const pct=Math.max(lessonPercent,Math.round(lessonSeen.size/slides.length*100));
   if(pct>lessonPercent){lessonPercent=pct;renderLessonProgress();clearTimeout(lessonSaveTimer);lessonSaveTimer=setTimeout(()=>saveProgress({course_id:"6",section:"Lab",item_type:"lesson",item_id:labId,progress_percent:lessonPercent,last_position:lessonSeen.size,completed:lessonPercent>=100}),750);}
  }
 },{threshold:.35});
 slides.forEach((slide,i)=>{slide.dataset.studyIndex=String(i);lessonObserver.observe(slide);});
}
function injectExamTools(){
 const exam=$("examScreen"),form=$("labExamForm");if(!exam||!form||$("bsExamTools"))return;
 const bar=document.createElement("div");bar.id="bsExamTools";bar.className="bs-exam-tools";
 bar.innerHTML='<div class="bs-exam-tools-top"><span id="bsExamAnswered">0 / 40 answered</span><span>TIME LEFT <strong class="bs-exam-timer" id="bsExamTimer">45:00</strong></span></div><div class="bs-exam-progress"><span id="bsExamProgressBar"></span></div><nav class="bs-exam-nav" id="bsExamNav" aria-label="Exam question navigation"></nav>';
 const instructions=exam.querySelector(".exam-instructions");if(instructions)instructions.insertAdjacentElement("afterend",bar);else form.insertAdjacentElement("beforebegin",bar);
 form.addEventListener("input",updateExamProgress);form.addEventListener("change",updateExamProgress);
 buildExamNavigation();
}
function buildExamNavigation(){
 const form=$("labExamForm"),nav=$("bsExamNav");if(!form||!nav)return;
 const cards=[...form.querySelectorAll(".exam-question")];if(!cards.length)return;
 nav.innerHTML="";
 cards.forEach((card,i)=>{
  const b=document.createElement("button");b.type="button";b.textContent=String(i+1);b.title="Go to question "+(i+1);
  b.addEventListener("click",()=>{card.scrollIntoView({behavior:reducedMotion()?"auto":"smooth",block:"center"});});
  nav.appendChild(b);
 });
 updateExamProgress();
}
function examQuestionAnswered(card){
 return [...card.querySelectorAll("input,textarea")].some(el=>el.type==="radio"||el.type==="checkbox"?el.checked:el.value.trim().length>0);
}
function updateExamProgress(){
 const form=$("labExamForm");if(!form)return;
 const cards=[...form.querySelectorAll(".exam-question")],answered=cards.filter(examQuestionAnswered).length;
 if($("bsExamAnswered"))$("bsExamAnswered").textContent=answered+" / "+cards.length+" answered";
 if($("bsExamProgressBar"))$("bsExamProgressBar").style.width=(cards.length?answered/cards.length*100:0)+"%";
 const nav=$("bsExamNav");if(nav)[...nav.children].forEach((b,i)=>b.classList.toggle("answered",Boolean(cards[i]&&examQuestionAnswered(cards[i]))));
}
function startExamTimer(){
 injectExamTools();
 const form=$("labExamForm");if(!form||!form.children.length)return;
 if(!examStartedAt||examAttemptSaved)examStartedAt=Date.now();
 clearInterval(examTimer);
 const totalSeconds=45*60;
 const tick=()=>{
  const left=Math.max(0,totalSeconds-Math.floor((Date.now()-examStartedAt)/1000));
  const m=String(Math.floor(left/60)).padStart(2,"0"),s=String(left%60).padStart(2,"0");
  if($("bsExamTimer"))$("bsExamTimer").textContent=m+":"+s;
  if(left===0){clearInterval(examTimer);if(!$("submitLabExam").disabled){toast("Time is up. Your exam is being submitted.");$("submitLabExam").click();}}
 };
 tick();examTimer=setInterval(tick,1000);buildExamNavigation();
}
function objectiveStatsFromNativeExam(){
 const sections=window.LAB_EXAM||[];let correct=0,objective=0,answered=0,total=0;
 sections.forEach(section=>section.items.forEach(item=>{
  total++;
  const card=$("labExamForm")?.querySelector('[data-qid="'+item.id+'"]');if(!card)return;
  if(section.section==="Fill in the Blank"){
   objective++;const input=card.querySelector("input");const value=norm(input?.value);
   if(input?.value.trim())answered++;
   if(value&&(item.answers||[]).some(a=>norm(a)===value))correct++;
  }else if(section.section==="True / False"){
   objective++;const selected=card.querySelector('input[type="radio"]:checked');if(selected)answered++;
   if(selected&&selected.value===String(item.answer))correct++;
  }else if(section.section==="Multiple Choice"){
   objective++;const selected=card.querySelector('input[type="radio"]:checked');if(selected)answered++;
   if(selected&&Number(selected.value)===item.answer)correct++;
  }else{
   const area=card.querySelector("textarea");if(area?.value.trim())answered++;
  }
 }));
 return {correct_count:correct,objective_total:objective,answered_count:answered,question_total:total,score_percent:objective?correct/objective*100:0};
}
async function persistNativeExam(){
 if(examAttemptSaved)return;
 examAttemptSaved=true;clearInterval(examTimer);
 const stats=objectiveStatsFromNativeExam();
 stats.course_id="6";stats.exam_id="ecology-lab-40";stats.duration_seconds=examStartedAt?Math.max(0,Math.round((Date.now()-examStartedAt)/1000)):0;
 await saveAttempt(stats);
 const result=$("examResult");if(result){
  const note=document.createElement("p");note.className="study-overview-sub";note.textContent=activeUser?"Exam result saved to your account history.":"Exam result saved on this device. Sign in to sync it.";
  result.appendChild(note);
 }
 toast("Exam result saved.");
}
function attachNativeExamHandlers(){
 const submit=$("submitLabExam"),reset=$("resetLabExam");
 if(submit&&!submit.dataset.studyBound){
  submit.dataset.studyBound="1";
  submit.addEventListener("click",()=>setTimeout(persistNativeExam,80));
 }
 if(reset&&!reset.dataset.studyBound){
  reset.dataset.studyBound="1";
  reset.addEventListener("click",()=>{examAttemptSaved=false;examStartedAt=Date.now();clearInterval(examTimer);setTimeout(()=>{startExamTimer();updateExamProgress();},150);});
 }
}
function injectPracticePanel(){
 const exam=$("examScreen");if(!exam||$("bsPractice"))return;
 const node=document.createElement("section");node.id="bsPractice";node.className="bs-practice";
 node.innerHTML='<h2>Question bank practice</h2><p>Build a focused practice set from the questions your administrator has added. Objective questions are graded automatically; written answers include model answers for self-checking.</p><div class="bs-practice-controls"><label>COURSE<select id="bsPracticeCourse">'+COURSES.map(c=>'<option value="'+c.id+'">'+esc(c.name)+'</option>').join("")+'</select></label><label>QUESTION COUNT<select id="bsPracticeCount"><option value="5">5 questions</option><option value="10" selected>10 questions</option><option value="20">20 questions</option><option value="50">All available</option></select></label></div><button type="button" class="bs-practice-start" id="bsPracticeStart">Build practice set</button><div id="bsPracticeContent"></div>';
 const result=$("examResult");
 if(result)result.insertAdjacentElement("afterend",node);
 else $("examScreen").appendChild(node);
 $("bsPracticeStart").addEventListener("click",startQuestionBankPractice);
}
async function startQuestionBankPractice(){
 const host=$("bsPracticeContent");if(!host)return;
 if(!client||!activeUser){host.innerHTML='<div class="study-resource-empty">Sign in to load the shared question bank.</div>';return;}
 const courseId=$("bsPracticeCourse").value,count=Number($("bsPracticeCount").value)||10;
 $("bsPracticeStart").disabled=true;$("bsPracticeStart").textContent="Loading questions…";
 const {data,error}=await client.from("question_bank").select("*").eq("course_id",courseId).order("created_at",{ascending:false});
 $("bsPracticeStart").disabled=false;$("bsPracticeStart").textContent="Build practice set";
 if(error){host.innerHTML='<div class="study-resource-empty">Questions could not be loaded: '+esc(error.message)+'</div>';return;}
 const rows=(data||[]).sort(()=>Math.random()-.5).slice(0,count);
 if(!rows.length){host.innerHTML='<div class="study-resource-empty">There are no admin questions for this course yet.</div>';return;}
 practiceQuestions=rows;practiceStartedAt=Date.now();
 host.innerHTML="";
 const form=document.createElement("form");form.id="bsPracticeForm";form.noValidate=true;
 rows.forEach((q,i)=>{
  const type=String(q.question_type||"Short answer").toLowerCase();
  const card=document.createElement("article");card.className="bs-practice-question";card.dataset.qid=q.id;
  let control="";
  const choices=Array.isArray(q.choices)?q.choices:[];
  if(type.includes("multiple")&&choices.length){
   control='<div class="bs-practice-options">'+choices.map((choice,j)=>'<label><input type="radio" name="q'+i+'" value="'+esc(choice)+'"><span>'+String.fromCharCode(65+j)+'. '+esc(choice)+'</span></label>').join("")+'</div>';
  }else if(type.includes("true")){
   control='<div class="bs-practice-options"><label><input type="radio" name="q'+i+'" value="True"><span>True</span></label><label><input type="radio" name="q'+i+'" value="False"><span>False</span></label></div>';
  }else if(type.includes("fill")){
   control='<input type="text" name="q'+i+'" placeholder="Your answer...">';
  }else control='<textarea name="q'+i+'" placeholder="Write your answer..."></textarea>';
  card.innerHTML='<div class="bs-practice-qmeta">'+esc(q.question_type||"Question")+' · '+(i+1)+' / '+rows.length+'</div><h3>'+esc(q.question)+'</h3>'+control;
  form.appendChild(card);
 });
 const submit=document.createElement("button");submit.type="submit";submit.className="bs-practice-submit";submit.textContent="Submit practice set";form.appendChild(submit);
 form.addEventListener("submit",gradeQuestionBankPractice);
 host.appendChild(form);
}
async function gradeQuestionBankPractice(event){
 event.preventDefault();
 const form=event.currentTarget;let correct=0,objective=0,answered=0;
 practiceQuestions.forEach((q,i)=>{
  const card=form.querySelector('[data-qid="'+q.id+'"]');const type=String(q.question_type||"").toLowerCase();
  let value="",isObj=false,isCorrect=false,correctText=q.correct_answer||q.answer||"",selectedIndex=-1;
  const choices=Array.isArray(q.choices)?q.choices:[];
  if(type.includes("multiple")||type.includes("true")){
   isObj=true;const picked=card.querySelector('input[type="radio"]:checked');value=picked?.value||"";
   if(type.includes("multiple"))selectedIndex=choices.findIndex(choice=>String(choice)===String(value));
  }else if(type.includes("fill")){
   isObj=true;value=card.querySelector('input[type="text"]')?.value.trim()||"";
  }else value=card.querySelector("textarea")?.value.trim()||"";
  if(value)answered++;
  if(isObj){
   objective++;
   const expected=norm(q.correct_answer||q.answer||"");
   const correctIndex=choices.findIndex((choice,j)=>expected===norm(choice)||expected===norm("Option "+String.fromCharCode(65+j))||expected===norm(String.fromCharCode(65+j)));
   const accepted=String(q.correct_answer||q.answer||"").split(/[;|]/).map(norm).filter(Boolean);
   isCorrect=!!value&&(correctIndex>=0?selectedIndex===correctIndex:accepted.includes(norm(value)));
   if(isCorrect)correct++;
  }
  const feedback=document.createElement("div");feedback.className="bs-practice-feedback";
  feedback.innerHTML=(isObj?'<strong>'+(isCorrect?"Correct ✓":"Review this answer")+'</strong><br>':'<strong>Model answer · self-check</strong><br>')+esc(correctText||"No model answer supplied.");
  card.appendChild(feedback);
  card.querySelectorAll("input,textarea").forEach(el=>el.disabled=true);
 });
 const btn=form.querySelector("button[type=submit]");if(btn)btn.disabled=true;
 const stats={course_id:$("bsPracticeCourse").value,exam_id:"question-bank-"+$("bsPracticeCourse").value,correct_count:correct,objective_total:objective,answered_count:answered,question_total:practiceQuestions.length,score_percent:objective?correct/objective*100:0,duration_seconds:Math.max(0,Math.round((Date.now()-practiceStartedAt)/1000))};
 const result=document.createElement("div");result.className="bs-practice-result";
 result.innerHTML='<strong>'+(objective?correct+" / "+objective+" · "+Math.round(stats.score_percent)+"%":"Self-check completed")+'</strong>'+answered+' of '+practiceQuestions.length+' questions answered. '+(objective?'Written questions are evaluated using the model answers.':'This set contains only written questions and needs manual self-checking.');
 form.appendChild(result);
 await saveAttempt(stats);
 toast("Practice result saved.");
}
function initScreenObservers(){
 const observer=new MutationObserver(()=>{
  if($("sectionScreen")?.classList.contains("active")||$("labListScreen")?.classList.contains("active"))renderSectionResources();
  if($("readerScreen")?.classList.contains("active"))setupLessonTracking();
  const examNow=$("examScreen")?.classList.contains("active");
  if(examNow){
   if(!wasExamActive){examAttemptSaved=false;examStartedAt=Date.now();}
   injectExamTools();injectPracticePanel();attachNativeExamHandlers();
   if($("labExamForm")?.children.length)startExamTimer();
   wasExamActive=true;
  }else{clearInterval(examTimer);wasExamActive=false;}
 });
 document.querySelectorAll(".screen").forEach(el=>observer.observe(el,{attributes:true,attributeFilter:["class"]}));
 const stack=$("slideStack");
 if(stack)new MutationObserver(()=>{if($("readerScreen")?.classList.contains("active"))setTimeout(setupLessonTracking,40);}).observe(stack,{childList:true});
 const form=$("labExamForm");
 if(form)new MutationObserver(()=>{if($("examScreen")?.classList.contains("active")){buildExamNavigation();updateExamProgress();}}).observe(form,{childList:true,subtree:true});
}
function init(){
 const link=document.createElement("link");link.rel="stylesheet";link.href="study-tools.css";document.head.appendChild(link);
 injectDashboard();injectPdfModal();injectLessonProgress();injectExamTools();injectPracticePanel();attachNativeExamHandlers();initScreenObservers();
 if(client){
  client.auth.getSession().then(({data})=>{
   activeUser=data?.session?.user||null;
   if(activeUser){migrateLocalProgress().finally(loadLearningData);}else loadLearningData();
  }).catch(()=>loadLearningData());
  client.auth.onAuthStateChange((_event,session)=>{
   activeUser=session?.user||null;
   setTimeout(async()=>{
    if(activeUser)await migrateLocalProgress();
    else{progressRows=getLocalProgress();attemptRows=getLocalAttempts();}
    await loadLearningData();
    if($("sectionScreen")?.classList.contains("active")||$("labListScreen")?.classList.contains("active"))renderSectionResources();
   },0);
  });
 }else loadLearningData();
}
window.BioStudyTools={openPdfResource,refreshDashboard:loadLearningData,saveProgress};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
(function(){
"use strict";
const CONFIG = window.BIOSTUDY_SUPABASE || {};
const hasConfig = Boolean(CONFIG.url && CONFIG.anonKey && window.supabase && window.supabase.createClient);
const client = hasConfig ? window.supabase.createClient(CONFIG.url, CONFIG.anonKey) : null;
const LOCAL_KEY = "biostudy-personal-notes-v1";
const $ = (id) => document.getElementById(id);
const escapeHTML = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const coursesList = [
  {id:"1",name:"Principle of Bacteriology"},
  {id:"2",name:"Principle of Genetics"},
  {id:"3",name:"Cell Biology"},
  {id:"4",name:"Chordates"},
  {id:"5",name:"Phycology"},
  {id:"6",name:"Ecology and Environment"}
];
let user = null;
let profile = null;
let notes = [];
let editingNote = null;
let authMode = "login";
let editingQuestion = null;
let adminResources = [];
let adminQuestions = [];

// Shared client/state bridge for the optional study tools module.
window.BIOSTUDY_CLIENT = client;
window.BIOSTUDY_GET_USER = () => user;
window.BIOSTUDY_GET_PROFILE = () => profile;

function show(name){
  document.querySelectorAll(".screen").forEach(el=>el.classList.toggle("active",el.id===name+"Screen"));
  window.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
}
function message(id,text,type){
  const el=$(id); if(!el)return;
  el.textContent=text || ""; el.className="workspace-message"+(type?" "+type:"");
  el.hidden=!text;
}
function localNotes(){
  try{
    const parsed=JSON.parse(localStorage.getItem(LOCAL_KEY)||"[]");
    return Array.isArray(parsed)?parsed:[];
  }catch(_){return [];}
}
function setLocalNotes(list){
  try{localStorage.setItem(LOCAL_KEY,JSON.stringify(list));}catch(_){}
}
function courseName(id){const found=coursesList.find(c=>c.id===String(id));return found?found.name:"General";}
function courseOptions(selected){
  return '<option value="">General / Not assigned</option>'+coursesList.map(c=>'<option value="'+c.id+'" '+(String(selected||"")===c.id?"selected":"")+'>'+escapeHTML(c.name)+'</option>').join("");
}
function setAccountState(){
  const logged=Boolean(user);
  $("accountShortcut").setAttribute("aria-label",logged?"Open account":"Sign in");
  $("accountShortcut").title=logged?"Account":"Sign in";
  $("accountLabel").textContent=logged?"Account":"Sign in";
  $("adminShortcut").hidden=!(logged&&profile&&profile.role==="admin");
  if(logged){
    $("accountProfile").hidden=false;
    $("accountFormCard").hidden=true;
    $("profileEmail").textContent=user.email||"Signed-in student";
    $("profileName").textContent=(profile&&profile.display_name)||user.user_metadata?.display_name||"BioStudy student";
    $("profileRole").textContent=(profile&&profile.role)||"student";
    $("profileInitial").textContent=(($("profileName").textContent||"B").trim()[0]||"B").toUpperCase();
  }else{
    $("accountProfile").hidden=true;
    $("accountFormCard").hidden=false;
  }
}
async function refreshProfile(){
  profile=null;
  if(!client||!user)return;
  const {data,error}=await client.from("profiles").select("id,display_name,role").eq("id",user.id).maybeSingle();
  if(error){console.warn("BioStudy profile:",error.message);return;}
  profile=data||null;
}
async function migrateLocalNotes(){
  if(!client||!user)return;
  const pending=localNotes();
  if(!pending.length)return;
  const payload=pending.map(n=>({
    user_id:user.id,course_id:String(n.course_id||""),title:String(n.title||"Untitled note"),
    body:String(n.body||""),created_at:n.created_at||new Date().toISOString(),updated_at:n.updated_at||new Date().toISOString()
  }));
  const {error}=await client.from("study_notes").insert(payload);
  if(!error){setLocalNotes([]);message("notesMessage","Your notes from this device were copied to your account.","success");}
  else{console.warn("Local note migration:",error.message);message("notesMessage","Cloud sync is not ready yet. Your device notes have been kept safe.","error");}
}
async function loadNotes(){
  if(client&&user){
    const {data,error}=await client.from("study_notes").select("*").order("updated_at",{ascending:false});
    if(error){notes=localNotes();message("notesMessage","Cloud notes could not load. Showing notes saved on this device. "+error.message,"error");}
    else{notes=data||[];message("notesMessage","","");}
  }else{
    notes=localNotes().sort((a,b)=>String(b.updated_at||"").localeCompare(String(a.updated_at||"")));
    if(!hasConfig)message("notesMessage","Device-only mode: notes stay in this browser until Supabase is connected.","");
    else message("notesMessage","Sign in to sync notes across your devices. You can keep taking notes here for now.","");
  }
  renderNotes();
}
function renderNotes(){
  const q=($("notesSearch").value||"").trim().toLocaleLowerCase();
  const view=notes.filter(n=>(String(n.title||"")+" "+String(n.body||"")+" "+courseName(n.course_id)).toLocaleLowerCase().includes(q));
  $("noteCount").textContent=String(view.length)+" NOTES";
  if(!view.length){$("notesList").innerHTML='<div class="workspace-empty">No notes yet. Create your first personal study note above.</div>';return;}
  $("notesList").innerHTML=view.map(n=>{
    const date=n.updated_at?new Date(n.updated_at).toLocaleString():"";
    return '<article class="workspace-note" data-note-id="'+escapeHTML(n.id)+'"><div class="workspace-note-top"><div><h3>'+escapeHTML(n.title||"Untitled note")+'</h3><div class="workspace-note-meta">'+escapeHTML(courseName(n.course_id))+(date?" · "+escapeHTML(date):"")+'</div></div><div class="workspace-note-actions"><button class="workspace-mini" data-edit-note="'+escapeHTML(n.id)+'" type="button">Edit</button><button class="workspace-mini" data-delete-note="'+escapeHTML(n.id)+'" type="button">Delete</button></div></div><p>'+escapeHTML(n.body||"")+'</p></article>';
  }).join("");
  $("notesList").querySelectorAll("[data-edit-note]").forEach(btn=>btn.addEventListener("click",()=>editNote(btn.dataset.editNote)));
  $("notesList").querySelectorAll("[data-delete-note]").forEach(btn=>btn.addEventListener("click",()=>deleteNote(btn.dataset.deleteNote)));
}
function editNote(id){
  const found=notes.find(n=>String(n.id)===String(id)); if(!found)return;
  editingNote=found;
  $("noteTitle").value=found.title||"";
  $("noteCourse").value=String(found.course_id||"");
  $("noteBody").value=found.body||"";
  $("saveNoteButton").textContent="Update note";
  $("cancelNoteEdit").hidden=false;
  $("noteTitle").focus();
  window.scrollTo({top:0,behavior:"smooth"});
}
function clearNoteForm(){
  editingNote=null;$("noteForm").reset();$("noteCourse").value="";
  $("saveNoteButton").textContent="Save note";$("cancelNoteEdit").hidden=true;
}
async function saveNote(event){
  event.preventDefault();
  const title=$("noteTitle").value.trim(),body=$("noteBody").value.trim();
  if(!title||!body){message("notesMessage","Add both a title and note text before saving.","error");return;}
  const now=new Date().toISOString();
  const values={title,body,course_id:$("noteCourse").value||"",updated_at:now};
  $("saveNoteButton").disabled=true;
  if(client&&user){
    let result;
    if(editingNote){result=await client.from("study_notes").update(values).eq("id",editingNote.id).select().single();}
    else{result=await client.from("study_notes").insert({...values,user_id:user.id}).select().single();}
    if(result.error){message("notesMessage","Could not save to your account: "+result.error.message,"error");}
    else{if(editingNote)notes=notes.map(n=>String(n.id)===String(editingNote.id)?result.data:n);else notes.unshift(result.data);message("notesMessage","Note saved to your BioStudy account.","success");clearNoteForm();renderNotes();}
  }else{
    const list=localNotes();
    if(editingNote){
      const updated=list.map(n=>String(n.id)===String(editingNote.id)?{...n,...values}:n);
      setLocalNotes(updated);notes=updated;
    }else{
      const created={id:"local-"+Date.now()+"-"+Math.random().toString(36).slice(2,7),...values,created_at:now};
      list.unshift(created);setLocalNotes(list);notes=list;
    }
    message("notesMessage","Note saved on this device. Sign in after connecting Supabase to sync it.","success");
    clearNoteForm();renderNotes();
  }
  $("saveNoteButton").disabled=false;
}
async function deleteNote(id){
  if(!confirm("Delete this study note?"))return;
  if(client&&user&&!String(id).startsWith("local-")){
    const {error}=await client.from("study_notes").delete().eq("id",id);
    if(error){message("notesMessage","Could not delete note: "+error.message,"error");return;}
  }else{
    const next=localNotes().filter(n=>String(n.id)!==String(id));setLocalNotes(next);
  }
  notes=notes.filter(n=>String(n.id)!==String(id));renderNotes();message("notesMessage","Note deleted.","success");
}
function setAuthMode(mode){
  authMode=mode;
  $("loginTab").classList.toggle("active",mode==="login");
  $("registerTab").classList.toggle("active",mode==="register");
  $("displayNameField").hidden=mode!=="register";
  $("accountSubmit").textContent=mode==="login"?"Sign in":"Create account";
  $("accountIntro").textContent=mode==="login"?"Sign in to sync your notes and access your study workspace.":"Create a student account. New accounts receive student access by default.";
  message("accountMessage","","");
}
async function handleAuth(event){
  event.preventDefault();
  if(!client){message("accountMessage","Cloud accounts are not connected yet. Add the Supabase project URL and publishable key in supabase-config.js, then deploy again.","error");return;}
  const email=$("accountEmail").value.trim(),password=$("accountPassword").value;
  $("accountSubmit").disabled=true;
  try{
    let result;
    if(authMode==="register"){
      result=await client.auth.signUp({email,password,options:{data:{display_name:$("registerName").value.trim()}}});
    }else{
      result=await client.auth.signInWithPassword({email,password});
    }
    if(result.error){message("accountMessage",result.error.message,"error");return;}
    if(authMode==="register"&&!result.data.session){
      message("accountMessage","Account created. Check your email for the confirmation link, then return here and sign in.","success");
    }else{
      user=result.data.user||result.data.session?.user||null;
      message("accountMessage","Sign-in successful. Your account and notes are being loaded.","success");
      // The auth-state listener refreshes the profile and notes once per actual session change.
    }
  }catch(err){
    console.error("BioStudy authentication:",err);
    message("accountMessage","Could not contact the account service. Check your connection and try again. "+(err?.message||""),"error");
  }finally{
    $("accountSubmit").disabled=false;
  }
}
async function afterAuth(){
  await refreshProfile();
  await migrateLocalNotes();
  setAccountState();
  await loadNotes();
}
async function signOut(){
  if(client){const {error}=await client.auth.signOut();if(error){message("accountMessage",error.message,"error");return;}}
  user=null;profile=null;setAccountState();await loadNotes();show("home");
}
function adminGuard(){
  if(!user||!profile||profile.role!=="admin"){show("account");message("accountMessage","The Admin Workspace is restricted to administrator accounts.","error");return false;}
  return true;
}
function renderResources(){
  const list=$("adminResourcesList");
  if(!adminResources.length){list.innerHTML='<div class="workspace-empty">No shared PDF resources have been uploaded yet.</div>';return;}
  list.innerHTML=adminResources.map(r=>'<article class="workspace-record"><strong>'+escapeHTML(r.title)+'</strong><small>'+escapeHTML(courseName(r.course_id))+' · '+escapeHTML(r.section||"General")+' · '+escapeHTML(r.description||"PDF resource")+'</small><div class="workspace-actions"><button class="workspace-mini" data-resource-open="'+escapeHTML(r.id)+'" type="button">Read PDF</button><button class="workspace-mini" data-resource-edit="'+escapeHTML(r.id)+'" type="button">Edit details</button><button class="workspace-mini" data-resource-delete="'+escapeHTML(r.id)+'" type="button">Delete</button></div></article>').join("");
  list.querySelectorAll("[data-resource-open]").forEach(btn=>btn.addEventListener("click",()=>openResource(btn.dataset.resourceOpen)));
  list.querySelectorAll("[data-resource-edit]").forEach(btn=>btn.addEventListener("click",()=>editResource(btn.dataset.resourceEdit)));
  list.querySelectorAll("[data-resource-delete]").forEach(btn=>btn.addEventListener("click",()=>deleteResource(btn.dataset.resourceDelete)));
}
async function loadResources(){
  const {data,error}=await client.from("course_resources").select("*").order("created_at",{ascending:false});
  if(error){message("adminMessage","Could not load PDF resources: "+error.message,"error");return;}
  adminResources=data||[];renderResources();
}
async function editResource(id){
  if(!adminGuard())return;
  const resource=adminResources.find(r=>r.id===id);if(!resource)return;
  const title=prompt("Resource title",resource.title||"");if(title===null)return;
  const description=prompt("Resource description",resource.description||"");if(description===null)return;
  const section=prompt("Section: General, Theory or Lab",resource.section||"General");if(section===null)return;
  const normalizedSection=["general","theory","lab"].find(x=>x===section.trim().toLowerCase());
  if(!title.trim()||!normalizedSection){message("adminMessage","Enter a title and use General, Theory or Lab as the section.","error");return;}
  const {error}=await client.from("course_resources").update({title:title.trim(),description:description.trim(),section:normalizedSection[0].toUpperCase()+normalizedSection.slice(1)}).eq("id",id);
  if(error){message("adminMessage","Could not update resource: "+error.message,"error");return;}
  message("adminMessage","Resource details updated.","success");await loadResources();
}
async function uploadResource(event){
  event.preventDefault();if(!adminGuard())return;
  const file=$("resourceFile").files[0];
  if(!file){message("adminMessage","Choose a PDF file first.","error");return;}
  if(file.type!=="application/pdf"&&!file.name.toLowerCase().endsWith(".pdf")){message("adminMessage","Only PDF files are accepted.","error");return;}
  if(file.size>20*1024*1024){message("adminMessage","This PDF is larger than the 20 MB limit.","error");return;}
  const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"-").slice(-90);
  const path=user.id+"/"+Date.now()+"-"+safeName;
  $("uploadResourceButton").disabled=true;
  const uploaded=await client.storage.from("course-resources").upload(path,file,{contentType:"application/pdf",upsert:false});
  if(uploaded.error){message("adminMessage","PDF upload failed: "+uploaded.error.message,"error");$("uploadResourceButton").disabled=false;return;}
  const record={course_id:$("resourceCourse").value,section:$("resourceSection")?.value||"General",title:$("resourceTitle").value.trim(),description:$("resourceDescription").value.trim(),file_path:path,uploaded_by:user.id};
  const saved=await client.from("course_resources").insert(record).select().single();
  if(saved.error){
    await client.storage.from("course-resources").remove([path]);
    message("adminMessage","The PDF was uploaded but its resource record could not be saved: "+saved.error.message,"error");
  }else{
    $("resourceForm").reset();message("adminMessage","PDF resource uploaded and added to the library.","success");await loadResources();
  }
  $("uploadResourceButton").disabled=false;
}
async function openResource(id){
  const resource=adminResources.find(r=>r.id===id);if(!resource)return;
  if(window.BioStudyTools?.openPdfResource){window.BioStudyTools.openPdfResource(resource);return;}
  const popup=window.open("about:blank","_blank");
  const {data,error}=await client.storage.from("course-resources").createSignedUrl(resource.file_path,300);
  if(error){if(popup)popup.close();message("adminMessage","Could not create a download link: "+error.message,"error");return;}
  if(popup)popup.location.href=data.signedUrl;
  else window.location.href=data.signedUrl;
}
async function deleteResource(id){
  if(!adminGuard()||!confirm("Delete this PDF resource?"))return;
  const resource=adminResources.find(r=>r.id===id);if(!resource)return;
  const removed=await client.storage.from("course-resources").remove([resource.file_path]);
  if(removed.error){message("adminMessage","File deletion failed: "+removed.error.message,"error");return;}
  const {error}=await client.from("course_resources").delete().eq("id",id);
  if(error){message("adminMessage","The file was deleted but the database record remains: "+error.message,"error");return;}
  message("adminMessage","PDF resource deleted.","success");await loadResources();
}
function parseChoices(raw){
  if(!raw.trim())return [];
  const parsed=JSON.parse(raw);
  if(!Array.isArray(parsed))throw new Error("Choices must be a JSON array.");
  return parsed;
}
async function saveQuestion(event){
  event.preventDefault();if(!adminGuard())return;
  let choices;
  try{choices=parseChoices($("questionChoices").value);}catch(err){message("questionMessage",err.message,"error");return;}
  const values={course_id:$("questionCourse").value,question_type:$("questionType").value,question:$("questionText").value.trim(),answer:$("questionAnswer").value.trim(),choices,correct_answer:$("questionCorrect").value.trim(),updated_at:new Date().toISOString()};
  $("saveQuestionButton").disabled=true;
  let result;
  if(editingQuestion){result=await client.from("question_bank").update(values).eq("id",editingQuestion).select().single();}
  else{result=await client.from("question_bank").insert({...values,created_by:user.id}).select().single();}
  $("saveQuestionButton").disabled=false;
  if(result.error){message("questionMessage","Could not save question: "+result.error.message,"error");return;}
  message("questionMessage",editingQuestion?"Question updated.":"Question added to the shared question bank.","success");
  editingQuestion=null;$("questionForm").reset();$("saveQuestionButton").textContent="Add question";$("cancelQuestionEdit").hidden=true;
  await loadQuestions();
}
async function loadQuestions(){
  const {data,error}=await client.from("question_bank").select("*").order("created_at",{ascending:false});
  if(error){message("questionMessage","Could not load questions: "+error.message,"error");return;}
  adminQuestions=data||[];
  const list=$("adminQuestionsList");
  if(!adminQuestions.length){list.innerHTML='<div class="workspace-empty">No managed questions have been added yet.</div>';return;}
  list.innerHTML=adminQuestions.map(q=>'<article class="workspace-record"><strong>'+escapeHTML(q.question)+'</strong><small>'+escapeHTML(courseName(q.course_id))+' · '+escapeHTML(q.question_type)+' · Answer: '+escapeHTML(q.answer)+'</small><div class="workspace-actions"><button class="workspace-mini" data-question-edit="'+escapeHTML(q.id)+'" type="button">Edit</button><button class="workspace-mini" data-question-delete="'+escapeHTML(q.id)+'" type="button">Delete</button></div></article>').join("");
  list.querySelectorAll("[data-question-edit]").forEach(btn=>btn.addEventListener("click",()=>editQuestion(btn.dataset.questionEdit)));
  list.querySelectorAll("[data-question-delete]").forEach(btn=>btn.addEventListener("click",()=>deleteQuestion(btn.dataset.questionDelete)));
}
function editQuestion(id){
  const q=adminQuestions.find(x=>x.id===id);if(!q)return;
  editingQuestion=id;$("questionCourse").value=q.course_id;$("questionType").value=q.question_type;$("questionText").value=q.question;$("questionAnswer").value=q.answer;$("questionChoices").value=JSON.stringify(q.choices||[],null,2);$("questionCorrect").value=q.correct_answer||"";
  $("saveQuestionButton").textContent="Update question";$("cancelQuestionEdit").hidden=false;
  window.scrollTo({top:$("questionForm").getBoundingClientRect().top+window.scrollY-90,behavior:"smooth"});
}
async function deleteQuestion(id){
  if(!adminGuard()||!confirm("Delete this question from the shared question bank?"))return;
  const {error}=await client.from("question_bank").delete().eq("id",id);
  if(error){message("questionMessage","Could not delete question: "+error.message,"error");return;}
  message("questionMessage","Question deleted.","success");await loadQuestions();
}
async function renderCourseResources(){
  if(!client||!user)return;
  const title=$("courseTitle")?.textContent||"";
  const course=coursesList.find(c=>c.name===title);if(!course)return;
  let panel=$("courseResourcesPanel");
  if(!panel){
    panel=document.createElement("section");panel.id="courseResourcesPanel";panel.className="workspace-card";
    const choices=document.querySelector("#courseScreen .choice-grid");
    if(choices)choices.insertAdjacentElement("afterend",panel);
  }
  panel.innerHTML="<h2>Shared course resources</h2><p>PDF materials uploaded by the BioStudy administrator.</p><div class='workspace-record-list'>Loading resources…</div>";
  const {data,error}=await client.from("course_resources").select("*").eq("course_id",course.id).order("created_at",{ascending:false});
  const target=panel.querySelector(".workspace-record-list");
  if(error){target.textContent="Resources could not be loaded.";return;}
  if(!data||!data.length){target.innerHTML='<div class="workspace-empty">No additional PDF resources for this course.</div>';return;}
  target.innerHTML=data.map(r=>'<article class="workspace-record"><strong>'+escapeHTML(r.title)+'</strong><small>'+escapeHTML(r.section||"General")+' · '+escapeHTML(r.description||"PDF material")+'</small><button class="workspace-mini" data-course-resource="'+escapeHTML(r.id)+'" type="button">Read PDF ↗</button></article>').join("");
  target.querySelectorAll("[data-course-resource]").forEach(btn=>btn.addEventListener("click",async()=>{
    const r=data.find(x=>x.id===btn.dataset.courseResource);if(!r)return;
    if(window.BioStudyTools?.openPdfResource){await window.BioStudyTools.openPdfResource(r);return;}
    const popup=window.open("about:blank","_blank");
    const {data:signed,error:signError}=await client.storage.from("course-resources").createSignedUrl(r.file_path,3600);
    if(signError){if(popup)popup.close();alert("Could not open PDF: "+signError.message);return;}
    if(popup)popup.location.href=signed.signedUrl;
    else window.location.href=signed.signedUrl;
  }));
}

function init(){
  $("noteCourse").innerHTML=courseOptions("");
  $("resourceCourse").innerHTML=coursesList.map(c=>'<option value="'+c.id+'">'+escapeHTML(c.name)+'</option>').join("");
  if(!$("resourceSection")){
    const field=document.createElement("div");field.className="workspace-field";
    field.innerHTML='<label for="resourceSection">SECTION</label><select id="resourceSection"><option value="General">General</option><option value="Theory">Theory</option><option value="Lab">Lab</option></select>';
    $("resourceCourse").closest(".workspace-field").insertAdjacentElement("afterend",field);
  }
  $("questionCourse").innerHTML=coursesList.map(c=>'<option value="'+c.id+'">'+escapeHTML(c.name)+'</option>').join("");
  if(!hasConfig){
    $("accountSetupWarning").hidden=false;
    $("accountFormCard").querySelectorAll("input,button").forEach(el=>{if(el.id!=="loginTab"&&el.id!=="registerTab")el.disabled=true;});
  }
  $("notesShortcut").addEventListener("click",async()=>{show("notes");clearNoteForm();await loadNotes();});
  $("accountShortcut").addEventListener("click",()=>{show("account");setAccountState();});
  $("adminShortcut").addEventListener("click",async()=>{if(!adminGuard())return;show("admin");await Promise.all([loadResources(),loadQuestions()]);});
  const notesFromHome=$("notesFromHome");
  if(notesFromHome)notesFromHome.addEventListener("click",async()=>{show("notes");clearNoteForm();await loadNotes();});
  $("notesBack").addEventListener("click",()=>show("home"));
  $("accountBack").addEventListener("click",()=>show("home"));
  $("adminBack").addEventListener("click",()=>show("home"));
  $("noteForm").addEventListener("submit",saveNote);
  $("cancelNoteEdit").addEventListener("click",clearNoteForm);
  $("notesSearch").addEventListener("input",renderNotes);
  $("accountForm").addEventListener("submit",handleAuth);
  $("loginTab").addEventListener("click",()=>setAuthMode("login"));
  $("registerTab").addEventListener("click",()=>setAuthMode("register"));
  $("signOutButton").addEventListener("click",signOut);
  $("resourceForm").addEventListener("submit",uploadResource);
  $("questionForm").addEventListener("submit",saveQuestion);
  $("cancelQuestionEdit").addEventListener("click",()=>{editingQuestion=null;$("questionForm").reset();$("saveQuestionButton").textContent="Add question";$("cancelQuestionEdit").hidden=true;});
  document.querySelectorAll(".screen").forEach(el=>new MutationObserver(()=>{
    if(el.id==="courseScreen"&&el.classList.contains("active"))renderCourseResources();
  }).observe(el,{attributes:true,attributeFilter:["class"]}));
  if(client){
    let authStateInitialized=false;
    let lastHandledUserId=null;
    client.auth.onAuthStateChange((_event,session)=>{
      const nextUser=session?.user||null;
      const nextUserId=nextUser?.id||null;
      if(authStateInitialized&&nextUserId===lastHandledUserId)return;
      authStateInitialized=true;
      lastHandledUserId=nextUserId;
      user=nextUser;
      Promise.resolve().then(()=>afterAuth()).catch(err=>{
        console.error("BioStudy auth refresh:",err);
        setAccountState();
        message("accountMessage","Account session loaded, but workspace data could not be refreshed: "+(err?.message||"Unknown error"),"error");
      });
    });
  }else{
    user=null;profile=null;setAccountState();loadNotes();
  }
  setAuthMode("login");
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
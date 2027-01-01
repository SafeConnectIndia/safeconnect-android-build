const HISTORY_KEY = "safeconnect_phone_history_v1";
const CONTACTS_KEY = "safeconnect_phone_contacts_v1";

function read(key) {
  try { return JSON.parse(localStorage.getItem(key) || "[]"); }
  catch { return []; }
}
function write(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
function safe(value) {
  return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

export function initPhoneTab(root) {
  if (!root) return;
  root.innerHTML = `
    <div class="phone-shell">
      <div class="phone-title-row"><div><p class="eyebrow">SIM CALLS</p><h2>Phone</h2></div><span class="phone-live-dot">● Ready</span></div>
      <div class="phone-tabs" role="tablist">
        <button class="phone-subtab active" data-view="dialer">Dialer</button>
        <button class="phone-subtab" data-view="recent">Recent</button>
        <button class="phone-subtab" data-view="contacts">Contacts</button>
      </div>
      <section class="phone-view active" data-panel="dialer">
        <div class="dial-display"><span>Enter phone number</span><input id="simNumber" type="tel" inputmode="tel" autocomplete="tel" placeholder=" " aria-label="Phone number"></div>
        <div class="dial-grid">
          ${["1","2","3","4","5","6","7","8","9","*","0","#"].map(n=>`<button class="dial-key" data-digit="${n}">${n}<small>${({"2":"ABC","3":"DEF","4":"GHI","5":"JKL","6":"MNO","7":"PQRS","8":"TUV","9":"WXYZ"}[n]||"")}</small></button>`).join("")}
        </div>
        <div class="dial-actions"><button id="clearNumber" class="round-action secondary-action" aria-label="Delete last digit">⌫</button><button id="simCall" class="round-action call-action" aria-label="Call">☎</button><button id="saveContact" class="round-action secondary-action" aria-label="Save contact">＋</button></div>
        <p class="phone-hint">SIM calls use your Android phone app and SIM selection.</p>
      </section>
      <section class="phone-view" data-panel="recent"><div id="recentList" class="phone-list"></div></section>
      <section class="phone-view" data-panel="contacts">
        <div class="contact-add"><input id="contactName" placeholder="Contact name" maxlength="50"><input id="contactNumber" type="tel" placeholder="Phone number" inputmode="tel"><button id="addContact" class="small-primary">Add contact</button></div>
        <div id="contactList" class="phone-list"></div>
      </section>
    </div>`;

  const number = root.querySelector("#simNumber");
  const renderLists = () => {
    const history = read(HISTORY_KEY);
    const contacts = read(CONTACTS_KEY);
    root.querySelector("#recentList").innerHTML = history.length ? history.slice(0,30).map(item=>`
      <button class="phone-list-item" data-call-number="${safe(item.number)}"><span class="list-avatar">↗</span><span><b>${safe(item.name || item.number)}</b><small>${safe(item.number)} · ${safe(item.time)}</small></span><span class="list-call">☎</span></button>`).join("") : '<p class="empty-state">Your recent SIM calls will appear here.</p>';
    root.querySelector("#contactList").innerHTML = contacts.length ? contacts.map(item=>`
      <div class="phone-list-item"><span class="list-avatar">${safe((item.name||"?").charAt(0).toUpperCase())}</span><span><b>${safe(item.name)}</b><small>${safe(item.number)}</small></span><button class="list-call" data-call-number="${safe(item.number)}">☎</button></div>`).join("") : '<p class="empty-state">Add your frequently used contacts here.</p>';
  };
  const openView = view => {
    root.querySelectorAll(".phone-subtab").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
    root.querySelectorAll(".phone-view").forEach(p=>p.classList.toggle("active",p.dataset.panel===view));
    if(view!=="dialer") renderLists();
  };
  root.querySelectorAll(".phone-subtab").forEach(b=>b.addEventListener("click",()=>openView(b.dataset.view)));
  root.querySelector(".dial-grid").addEventListener("click",e=>{
    const key=e.target.closest("[data-digit]");
    if(key){number.value+=key.dataset.digit;number.focus();}
  });
  root.querySelector("#clearNumber").onclick=()=>{number.value=number.value.slice(0,-1);number.focus();};
  const makeCall = raw => {
    const value=String(raw||"").trim();
    if(!value) return;
    const contacts=read(CONTACTS_KEY);
    const found=contacts.find(c=>c.number.replace(/\s/g,"")===value.replace(/\s/g,""));
    const history=read(HISTORY_KEY);
    history.unshift({number:value,name:found?.name||"",time:new Date().toLocaleString()});
    write(HISTORY_KEY,history.slice(0,100));
    const nativeDialer = window.Capacitor?.Plugins?.PhoneDialer;
    if (nativeDialer?.call) {
      nativeDialer.call({ number: value }).catch(error => alert(error?.message || "Could not place SIM call."));
    } else {
      window.location.href="tel:"+encodeURIComponent(value);
    }
  };
  root.querySelector("#simCall").onclick=()=>makeCall(number.value);
  root.querySelector("#saveContact").onclick=()=>{
    if(!number.value.trim()){number.focus();return;}
    root.querySelector("#contactNumber").value=number.value.trim();
    openView("contacts");root.querySelector("#contactName").focus();
  };
  root.querySelector("#addContact").onclick=()=>{
    const name=root.querySelector("#contactName").value.trim();
    const phone=root.querySelector("#contactNumber").value.trim();
    if(!name||!phone){alert("Enter contact name and phone number.");return;}
    const contacts=read(CONTACTS_KEY);
    contacts.push({name,number:phone});write(CONTACTS_KEY,contacts);
    root.querySelector("#contactName").value="";root.querySelector("#contactNumber").value="";
    renderLists();
  };
  root.addEventListener("click",e=>{
    const call=e.target.closest("[data-call-number]");
    if(call) makeCall(call.dataset.callNumber);
  });
  window.safeconnectSetDialNumber = value => {
    number.value = String(value || "");
    openView("dialer");
    number.focus();
  };
  renderLists();
}

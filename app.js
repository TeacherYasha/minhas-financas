/* Minhas Finanças — GitHub Pages + Google OAuth + Google Sheets API.
   A autorização REAL depende das permissões da Planilha Google; a lista de
   e-mails do frontend serve para feedback e não substitui a ACL do Google. */
(() => {
  'use strict';
  const CONFIG = window.FINANCAS_CONFIG || {};
  const SCOPES = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';
  const API = 'https://sheets.googleapis.com/v4/spreadsheets';
  const SHOPPING_TAB = 'ListasCompras';
  const PURCHASE_TYPES = ['Mercado e cozinha','Saúde','Lanches','Refeição fora','Outros','Moto'];
  const normalizePurchaseType = value => PURCHASE_TYPES.includes(value) ? value : 'Mercado e cozinha';
  const MONTHLY_BILL_COUNT = 24;
  const LAST_ACCOUNT_KEY = 'minhas-financas:ultimo-email-google';
  const $ = (s) => document.querySelector(s);
  const money = (cents) => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
  function parseBRLCents(raw){
    const value=String(raw??'').trim().replace(/\s/g,'').replace(/^R\$/i,'');
    if(!value)return null;
    let whole='',fraction='';
    if(/^\d+$/.test(value))whole=value;
    else if(/^\d+[,\.]\d{1,2}$/.test(value)){
      const match=value.match(/^(\d+)[,\.](\d{1,2})$/);whole=match[1];fraction=match[2];
    }else if(/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)){
      const parts=value.split(',');whole=parts[0].replace(/\./g,'');fraction=parts[1]||'';
    }else return NaN;
    const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
    return Number.isSafeInteger(cents)?cents:NaN;
  }
  function formatBRLField(input){
    const cents=parseBRLCents(input.value);
    if(cents===null){input.value='';input.classList.remove('money-invalid');return;}
    if(!Number.isSafeInteger(cents)||cents<0){input.classList.add('money-invalid');return;}
    input.value=money(cents);input.classList.remove('money-invalid');
  }
  function prepareBRLField(input){
    input.type='text';input.inputMode='decimal';input.placeholder='R$ 0,00';input.autocomplete='off';
    input.addEventListener('focus',()=>input.select());
    input.addEventListener('input',()=>input.classList.remove('money-invalid'));
    input.addEventListener('blur',()=>formatBRLField(input));
    return input;
  }
  const nowISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const currentMonth = () => nowISO().slice(0,7);
  const monthShift = (key,move) => { const [y,m]=key.split('-').map(Number),d=new Date(y,m-1+move,1); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`; };
  const monthLabel = (key) => new Date(`${key}-15T12:00:00`).toLocaleDateString('pt-BR',{month:'long',year:'numeric'});
  const makeId = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const HOUSE_CATEGORIES = ['Alimentação','Mercado','Itens de Limpeza','Casa e Cozinha','Mercado e cozinha','Lanches','Refeição fora','Moto','Contas','Aluguel','Energia','Água','Internet','Gasolina','Compras online','Saúde','Lazer','Educação','Outros','Outros gastos'];
  const PERSONAL_CATEGORIES = ['Cabelo / Barbeiro','Unhas / Beleza','Cuidados pessoais','Saúde','Vestuário','Lazer','Outros pessoais'];
  const COLORS = ['#78916a','#c5aa73','#a26d52','#869a91','#b3b78b','#b0786b','#92866e','#73835b','#ad9a83','#d1bb8d','#9ba39a'];
  let token = '', tokenExpires = 0, profile = null, oauthClient = null, entries = [], shoppingLists = [], shoppingDraft = null, shoppingDirty = false, shoppingSaving = false, shoppingRevision = 0, shoppingSaveTimer = null, shoppingSheetTabId = null, page = 'overview', month = currentMonth(), editingId = null, sheetTabId = null, isBusy = false, initialMonthResolved = false, navSequence = 0, navSwapTimer = null, navCleanTimer = null, navDetailTimer = null;
  let shoppingView='overview',navSelection='overview';
  let shoppingEditingFinalized=false,shoppingEditSnapshot=null;
  let selectedPurchaseWeek=null,selectedPurchaseWeekManual=false;

  function toast(message,isError=false) { const el=$('#toast');el.textContent=message;el.className=`toast visible${isError?' error':''}`;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('visible'),5200); }
  function setBusy(value) {isBusy=value;$('#saveEntry').disabled=value;$('#saveEntry').textContent=value?'Salvando...':editingId?'Salvar alterações':'Salvar despesa';}
  function rememberedEmail() {
    try {
      const email=String(localStorage.getItem(LAST_ACCOUNT_KEY)||'').trim().toLowerCase();
      return (CONFIG.ALLOWED_EMAILS||[]).some(allowed=>String(allowed).trim().toLowerCase()===email)?email:'';
    } catch {return '';}
  }
  function saveRememberedEmail(email) {try {localStorage.setItem(LAST_ACCOUNT_KEY,email);}catch {}}
  function clearRememberedEmail() {try {localStorage.removeItem(LAST_ACCOUNT_KEY);}catch {}}
  function updateLoginOptions() {
    const email=rememberedEmail();
    $('#loginButtonText').textContent=email?`Continuar como ${email}`:'Entrar com minha conta Google';
    $('#switchAccountButton').classList.toggle('hidden',!email);
    $('#loginHint').textContent=email?'Acesso rápido com o Google. Não guardamos senhas ou tokens de acesso.':'Acesso exclusivo para as contas autorizadas da família.';
  }
  function authValid() { return Boolean(token && Date.now() < tokenExpires - 60000); }
  async function googleRequest(url, options={}) {
    if (!authValid()) { showLoggedOut();throw Error('Sua sessão expirou. Entre novamente com o Google.'); }
    const result=await fetch(url,{...options,headers:{Authorization:`Bearer ${token}`,...(options.headers||{})}});
    if(!result.ok){let detail='';try { const body=await result.json();detail=body?.error?.message||''; }catch{}
      if(result.status===401) { showLoggedOut();throw Error('Sua sessão expirou. Faça login novamente.'); }
      if(result.status===403) throw Error('A conta não tem permissão para acessar esta planilha. Confira o compartilhamento e a autorização do Google.');
      throw Error(detail||`Erro no Google (${result.status}).`);
    }
    if(result.status===204)return null;
    return result.json();
  }
  const rangeURL = (range) => `${API}/${encodeURIComponent(CONFIG.SPREADSHEET_ID)}/values/${encodeURIComponent(`${CONFIG.SHEET_NAME}!${range}`)}`;
  const shoppingRangeURL = (range) => `${API}/${encodeURIComponent(CONFIG.SPREADSHEET_ID)}/values/${encodeURIComponent(`${SHOPPING_TAB}!${range}`)}`;
  async function loadRows(showNotice=false) {
    const result=await googleRequest(`${rangeURL('A2:S')}?valueRenderOption=UNFORMATTED_VALUE`);
    entries=(result.values||[]).map((a,i)=>({row:i+2,id:String(a[0]||''),description:String(a[1]||''),type:String(a[2]||'Saída'),category:String(a[3]||'Outros gastos'),cents:Math.round(Number(a[4]||0)*100),registered:String(a[5]||''),due:String(a[6]||''),status:String(a[7]||'Pendente'),installment:Number(a[8]||0),installments:Number(a[9]||0),group:String(a[10]||''),recurring:String(a[11]||'Não')==='Sim',by:String(a[12]||''),created:String(a[13]||''),payer:String(a[14]||'Não informado'),payment:String(a[15]||'Não informado'),scope:String(a[16]||'Casa'),person:String(a[17]||''),quantity:String(a[18]||'')})).filter(e=>e.id&&e.type==='Saída');
    // O mês atual permanece selecionado mesmo quando os lançamentos mais recentes são do mês anterior.
    if(!initialMonthResolved)initialMonthResolved=true;
    render(); if(showNotice)toast('Registros atualizados.');
  }
  async function loadSheetTabId() {
    if(sheetTabId!==null)return sheetTabId;
    const data=await googleRequest(`${API}/${encodeURIComponent(CONFIG.SPREADSHEET_ID)}?fields=sheets(properties(sheetId,title))`);
    const match=data.sheets?.find(s=>s.properties?.title===CONFIG.SHEET_NAME);
    if(!match)throw Error(`A aba ${CONFIG.SHEET_NAME} não foi encontrada na planilha.`);
    shoppingSheetTabId=data.sheets?.find(s=>s.properties?.title===SHOPPING_TAB)?.properties?.sheetId??null;
    sheetTabId=match.properties.sheetId;return sheetTabId;
  }
  function parseShoppingList(row,i){
    let items=[];try{const parsed=JSON.parse(row[4]||'[]');if(Array.isArray(parsed))items=parsed.map(item=>({id:String(item.id||makeId()),name:String(item.name||''),reportName:String(item.reportName||'').trim().slice(0,120),qty:Number(item.qty??1),unit:normalizeUnit(item.unit),unitCents:item.unitCents===null||item.unitCents===undefined?null:Number(item.unitCents),bought:Boolean(item.bought)})).slice(0,100);}catch{}
    return {row:i+2,id:String(row[0]||''),title:String(row[1]||''),date:String(row[2]||''),status:String(row[3]||'Planejada'),items,expenseId:String(row[5]||''),updated:String(row[6]||''),createdBy:String(row[7]||''),payer:String(row[8]||''),payment:String(row[9]||''),purchasedDate:String(row[10]||''),category:normalizePurchaseType(String(row[11]||''))};
  }
  async function loadShoppingLists(){
    await loadSheetTabId();if(shoppingSheetTabId===null)throw Error('A aba ListasCompras não foi encontrada na Planilha Google.');
    const data=await googleRequest(`${shoppingRangeURL('A2:L')}?valueRenderOption=UNFORMATTED_VALUE`);
    shoppingDataReady=true;
    shoppingLists=(data.values||[]).map(parseShoppingList).filter(list=>list.id).sort((a,b)=>b.updated.localeCompare(a.updated));
    if(shoppingDraft&&!shoppingDirty&&!shoppingEditingFinalized){const found=shoppingLists.find(item=>item.id===shoppingDraft.id);if(found)shoppingDraft={...found,items:found.items.map(item=>({...item}))};}
    if(page==='shopping')renderShopping();
    if(page==='reports')renderReports();
  }
  function showLoggedOut() {token='';tokenExpires=0;profile=null;entries=[];shoppingDataReady=false;shoppingLists=[];shoppingDraft=null;shoppingDirty=false;shoppingEditingFinalized=false;shoppingEditSnapshot=null;clearTimeout(shoppingSaveTimer);clearTimeout(navSwapTimer);clearTimeout(navCleanTimer);clearTimeout(navDetailTimer);navSequence++;$('.main-content').classList.remove('page-leaving','page-pre-enter','page-entering','page-soft-enter');$('#routeCurtain').className='route-curtain';initialMonthResolved=false;$('#app').classList.add('hidden');$('#login').classList.remove('hidden');updateLoginOptions();}
  function showLoggedIn() {$('#login').classList.add('hidden');$('#app').classList.remove('hidden');const name=profile?.name||profile?.email?.split('@')[0]||'Família';$('#sideName').textContent=name.split(' ')[0];$('#sideAvatar').textContent=name.charAt(0).toUpperCase();requestAnimationFrame(()=>syncNavIndicator(true));}
  function isYashaAccount() {return ['yashasantos10@gmail.com','yashamsantos@gmail.com'].includes(String(profile?.email||'').trim().toLowerCase());}
  async function login(forceAccountSelection=false) {
    if(!CONFIG.GOOGLE_CLIENT_ID || CONFIG.GOOGLE_CLIENT_ID.includes('CONFIGURAR_')) {toast('Falta configurar o Client ID Google. O site ainda está em preparação.',true);return;}
    try {
      if(!window.google?.accounts?.oauth2)throw Error('O serviço de login Google ainda não carregou. Aguarde e tente novamente.');
      if(!oauthClient) oauthClient=google.accounts.oauth2.initTokenClient({client_id:CONFIG.GOOGLE_CLIENT_ID,scope:SCOPES,include_granted_scopes:false,error_callback:error=>{
        if(error.type==='popup_failed_to_open')toast('O navegador bloqueou a janela do Google. Permita pop-ups para este site e tente novamente.',true);
      },callback:async response=>{
        if(response.error){toast(`Login não autorizado: ${response.error}`,true);return;}
        token=response.access_token;tokenExpires=Date.now()+(Number(response.expires_in||3500)*1000);
        try {
          profile=await googleRequest('https://www.googleapis.com/oauth2/v3/userinfo');
          const email=String(profile?.email||'').trim().toLowerCase();
          const allowed=new Set((Array.isArray(CONFIG.ALLOWED_EMAILS)?CONFIG.ALLOWED_EMAILS:[]).map(value=>String(value).trim().toLowerCase()));
          if(!email)throw Error('O Google não informou o e-mail da conta. Tente entrar novamente e autorize o acesso ao perfil.');
          if(profile.email_verified!==true)throw Error(`O Google não confirmou o e-mail ${email}. Confira sua conta Google.`);
          if(!allowed.has(email))throw Error(`A conta selecionada foi ${email}, que não está na lista da família. Escolha um dos três e-mails autorizados.`);
          await loadSheetTabId();await loadRows();await loadShoppingLists().catch(error=>{console.warn('Registros de compras indisponíveis:',error.message);});saveRememberedEmail(email);showLoggedIn();toast(`Bem-vindo(a), ${profile.given_name||'família'}!`);
        }catch(error){showLoggedOut();toast(error.message||'Não foi possível entrar.',true);}
      }});
      const email=forceAccountSelection?'':rememberedEmail();
      oauthClient.requestAccessToken(email?{prompt:'',login_hint:email}:{prompt:'select_account'});
    }catch(error){toast(error.message,true);}
  }
  function logout() {if(token&&window.google?.accounts?.oauth2)google.accounts.oauth2.revoke(token,()=>{});clearRememberedEmail();showLoggedOut();}
  function addMonths(iso,n) {const [y,m,d]=iso.split('-').map(Number);const idx=y*12+m-1+n;const yy=Math.floor(idx/12),mm=(idx%12)+1;const max=new Date(yy,mm,0).getDate();return `${yy}-${String(mm).padStart(2,'0')}-${String(Math.min(max,d)).padStart(2,'0')}`;}
  async function appendRows(records) {
    await googleRequest(`${rangeURL('A:S')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({majorDimension:'ROWS',values:records})});
  }
  function cellValuesFromForm() {
    const description=$('#description').value.trim(),cents=parseBRLCents($('#amount').value),due=$('#dueDate').value;
    const installments=Number($('#installments').value),recurring=$('#recurring').checked;
    if(!description || !Number.isSafeInteger(cents) || cents<=0 || cents>100000000000 || !/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isInteger(installments)||installments<1||installments>60||(recurring&&installments>1))throw Error('Confira a descrição, o valor em reais, a data e o número de parcelas. Use R$ 100,00, por exemplo.');
    const scope=$('#scope').value,person=scope==='Pessoal'?$('#person').value:'';
    const payer=$('#payer').value,payment=$('#payment').value,quantity=$('#quantity').value.trim();
    if(!payer || !payment || (scope==='Pessoal'&&!person))throw Error('Informe quem pagou, a forma de pagamento e, para gastos pessoais, de quem é a despesa.');
    return {description,cents,due,installments,recurring,category:$('#category').value,settled:$('#settled').checked,payer,payment,scope,person,quantity};
  }
  function makeRow({id,description,cents,due,category,settled,installment,installments,group,recurring,registered,created,payer,payment,scope,person,quantity,by}) {
    return [id,description,'Saída',category,cents/100,registered,due,settled?'Pago':'Pendente',installment||'',installments||'',group||'',recurring?'Sim':'Não',by||profile.email,created,payer||'',payment||'Não informado',scope||'Casa',person||'',quantity||''];
  }
  function canRepeatExpense(record) {
    return record?.type==='Saída'&&!record.recurring&&record.installments<=1&&!record.group&&!record.id.startsWith('compra-');
  }
  const sheetCell=value=>({userEnteredValue:typeof value==='number'?{numberValue:value}:{stringValue:String(value??'')}});
  async function repeatExistingExpense(record,form) {
    if(!canRepeatExpense(record))throw Error('Somente despesas avulsas podem iniciar uma conta mensal.');

    const sheetId=await loadSheetTabId();
    const {values}=await googleRequest(`${rangeURL(`A${record.row}:S${record.row}`)}?valueRenderOption=UNFORMATTED_VALUE`);
    const current=values?.[0];
    if(!current||current[0]!==record.id||current[2]!=='Saída'||current[10]||current[11]==='Sim'||Number(current[9]||0)>1){
      throw Error('Este lançamento mudou na planilha. Atualize a página antes de tentar novamente.');
    }

    const group=record.id;
    const series={...form,installments:0,group};
    const first=makeRow({...series,id:record.id,registered:record.registered,created:record.created,by:record.by});
    const registered=nowISO(),created=new Date().toISOString();
    const future=Array.from({length:MONTHLY_BILL_COUNT-1},(_,index)=>makeRow({
      ...series,id:makeId(),due:addMonths(form.due,index+1),settled:false,registered,created
    }));
    const requests=[
      {updateCells:{start:{sheetId,rowIndex:record.row-1,columnIndex:0},rows:[{values:first.map(sheetCell)}],fields:'userEnteredValue'}},
      {appendCells:{sheetId,rows:future.map(row=>({values:row.map(sheetCell)})),fields:'userEnteredValue'}}
    ];
    await googleRequest(`${API}/${encodeURIComponent(CONFIG.SPREADSHEET_ID)}:batchUpdate`,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests})
    });
  }
  async function saveForm(event) {
    event.preventDefault();if(isBusy)return;
    setBusy(true);
    try {
      const form=cellValuesFromForm();const registered=nowISO(),created=new Date().toISOString();
      if(editingId) {
        const record=entries.find(r=>r.id===editingId);if(!record)throw Error('Registro não encontrado. Atualize a página.');
        if(form.recurring&&!record.recurring) {
          await repeatExistingExpense(record,form);
        } else {
          const row=makeRow({...form,id:record.id,installment:record.installment,installments:record.installments,group:record.group,recurring:record.recurring,registered:record.registered,created:record.created,by:record.by});
          await googleRequest(rangeURL(`A${record.row}:S${record.row}`)+'?valueInputOption=RAW',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({majorDimension:'ROWS',values:[row]})});
        }
      } else {
        const count=form.recurring?MONTHLY_BILL_COUNT:form.installments,group=count>1?makeId():'',base=Math.floor(form.cents/form.installments),remainder=form.cents%form.installments;
        const rows=Array.from({length:count},(_,i)=>makeRow({...form,id:makeId(),cents:form.recurring?form.cents:base+(i<remainder?1:0),due:addMonths(form.due,i),settled:i===0&&count===1?form.settled:false,installment:form.installments>1?i+1:'',installments:form.installments>1?form.installments:'',group,registered,created}));
        await appendRows(rows);
      }
      month=form.due.slice(0,7);closeModal();await loadRows();toast('Lançamento salvo na sua Planilha Google.');
    }catch(error){toast(error.message||'Erro ao salvar.',true);}finally{setBusy(false);}
  }
  async function setStatus(id) {
    try{const r=entries.find(e=>e.id===id);if(!r)return;const next=r.status==='Pendente'?'Pago':'Pendente';await googleRequest(rangeURL(`H${r.row}`)+'?valueInputOption=RAW',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({values:[[next]]})});await loadRows();toast('Situação atualizada.');}catch(error){toast(error.message,true);}
  }
  async function deleteRecord(id) {
    const r=entries.find(e=>e.id===id);if(!r||!confirm(`Excluir o registro "${r.description}" de ${monthLabel(r.due.slice(0,7))}?`))return;
    try{const sheetId=await loadSheetTabId();await googleRequest(`${API}/${encodeURIComponent(CONFIG.SPREADSHEET_ID)}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests:[{deleteDimension:{range:{sheetId,dimension:'ROWS',startIndex:r.row-1,endIndex:r.row}}}]})});await loadRows();toast('Lançamento excluído.');}catch(error){toast(error.message,true);}
  }
  function openModal(kind='Saída',id=null){
    if(kind!=='Saída')return;editingId=id;$('#entryForm').reset();$('#dueDate').value=nowISO();$('#installments').value=1;
    $('#scope').value=page==='personal'?'Pessoal':'Casa';
    $('#payer').value=isYashaAccount()?'Yasha':'Crispim';
    $('#payment').value='';
    $('#modalTitle').textContent=id?'Editar despesa':'Nova despesa';
    $('#installments').disabled=Boolean(id);
    let record=null;
    if(id){
      record=entries.find(e=>e.id===id);if(!record)return;
      $('#description').value=record.description;$('#amount').value=money(record.cents);$('#dueDate').value=record.due;
      $('#recurring').checked=record.recurring;$('#installments').value=record.installments||1;$('#settled').checked=record.status!=='Pendente';
      $('#scope').value=record.scope;$('#person').value=record.person;$('#payer').value=['Crispim','Yasha','Ambos'].includes(record.payer)?record.payer:'';
      $('#payment').value=record.payment||'Não informado';$('#quantity').value=record.quantity;
    } else if(page==='personal'){$('#person').value=isYashaAccount()?'Yasha':'Crispim';}
    updateScope();
    if(record){if(![...$('#category').options].some(o=>o.value===record.category))$('#category').add(new Option(record.category,record.category));$('#category').value=record.category;}
    updateFormHints();$('#modalBackdrop').classList.remove('hidden');$('#description').focus();
  }
  function closeModal(){editingId=null;$('#modalBackdrop').classList.add('hidden');}
  function refreshCategories(){
    const selected=$('#category').value;
    const categories=$('#scope').value==='Pessoal'?PERSONAL_CATEGORIES:HOUSE_CATEGORIES;
    $('#category').replaceChildren();
    categories.forEach(c=>$('#category').add(new Option(c,c)));
    $('#category').value=categories.includes(selected)?selected:$('#scope').value==='Pessoal'?'Cuidados pessoais':'Alimentação';
  }
  function updateScope(){
    const isPersonal=$('#scope').value==='Pessoal';
    $('#personField').classList.toggle('hidden',!isPersonal);
    $('#person').required=isPersonal;
    refreshCategories();
  }
  function updateFormHints() {
    const record=editingId?entries.find(entry=>entry.id===editingId):null;
    const multiple=Number($('#installments').value)>1,recurring=$('#recurring').checked;
    const canConvert=canRepeatExpense(record);
    $('#recurring').disabled=Boolean(editingId)&&!canConvert;
    $('#installments').disabled=recurring||Boolean(editingId);
    $('#settled').disabled=(multiple||recurring)&&!editingId;
    $('#settledHelp').textContent=record?'(neste vencimento)':'(somente lançamento único)';
    $('#formHelp').textContent=editingId
      ? canConvert&&recurring
        ? `Este lançamento será o primeiro vencimento. Os próximos ${MONTHLY_BILL_COUNT-1} serão criados como pendentes.`
        : 'A alteração será aplicada somente a este registro.'
      : recurring
        ? `Serão criados ${MONTHLY_BILL_COUNT} vencimentos mensais a partir da data informada.`
        : multiple?'O valor total será dividido automaticamente entre os meses.':'';
  }
  function createCell(tag,text,className){const el=document.createElement(tag);if(text!==undefined&&text!==null)el.textContent=String(text);if(className)el.className=className;return el;}
  const dateLabel=(iso)=>/^\d{4}-\d{2}-\d{2}$/.test(iso)?new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR'):iso||'—';
  function newInstallment(){openModal('Saída');$('#installments').value='2';updateFormHints();}
  function newRecurring(){openModal('Saída');$('#recurring').checked=true;updateFormHints();}
  function emptyFeature(container,title,detail,action,onClick){
    const box=createCell('div',null,'feature-empty');box.append(createCell('strong',title),createCell('p',detail));
    const button=createCell('button',action,'feature-action');button.type='button';button.addEventListener('click',onClick);box.append(button);container.append(box);
  }
  const FOOD_WEEK_LIMIT=25000,FOOD_MONTH_LIMIT=100000;
  const isoLocalDate=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const sundayOf=iso=>{
    const date=new Date(`${iso}T12:00:00`);
    date.setDate(date.getDate()-date.getDay());
    return isoLocalDate(date);
  };
  function purchaseWeeksForMonth(period){
    const [year,month]=period.split('-').map(Number);
    const first= `${period}-01`;
    const last=isoLocalDate(new Date(year,month,0,12));
    const weeks=[];
    let cursor=new Date(`${sundayOf(first)}T12:00:00`);
    while(isoLocalDate(cursor)<=last){
      const saturday=new Date(cursor);saturday.setDate(cursor.getDate()+6);
      weeks.push({start:isoLocalDate(cursor),end:isoLocalDate(saturday)});
      cursor.setDate(cursor.getDate()+7);
    }
    return weeks;
  }
  function foodBudgetSnapshot(records,today=nowISO(),selectedWeek=null){
    // Mantém o período do mês independente da semana selecionada.
    const weekStart=selectedWeek||sundayOf(today);
    const saturday=new Date(`${weekStart}T12:00:00`);saturday.setDate(saturday.getDate()+6);
    const weekEnd=isoLocalDate(saturday),period=today.slice(0,7);
    // Cada despesa paga entra uma única vez no resumo. Registros antigos de
    // Mercado/Alimentação pertencem à categoria Mercado e cozinha.
    const allPaid=records.filter(e=>e.type==='Saída'&&e.status==='Pago'&&Number.isSafeInteger(e.cents)&&e.cents>=0&&/^\d{4}-\d{2}-\d{2}$/.test(e.due));
    const asType=entry=>{
      const category=entry.category;
      // 'Outros' é uma categoria geral da casa também. Incluir apenas
      // Outros registrados no Registro de compras, evitando gastos avulsos
      // sem vínculo com compras inflarem o total do painel.
      if(category==='Outros')return String(entry.id||'').startsWith('compra-')?'Outros':null;
      // Gasolina já lançada em Contas faz parte da Moto sem exigir
      // recadastro. Despesas Moto e compras Moto aparecem somente uma vez.
      if(category==='Gasolina')return 'Moto';
      return ['Mercado','Alimentação','Mercado e cozinha'].includes(category)?'Mercado e cozinha':PURCHASE_TYPES.includes(category)?category:null;
    };
    const inScope=allPaid.filter(e=>asType(e)!==null);
    const weekly=inScope.filter(e=>e.due>=weekStart&&e.due<=weekEnd);
    const monthly=inScope.filter(e=>e.due.startsWith(period));
    const weeklyByType=Object.fromEntries(PURCHASE_TYPES.map(type=>[type,weekly.filter(e=>asType(e)===type).reduce((sum,e)=>sum+e.cents,0)]));
    const weekAll=weekly.reduce((sum,e)=>sum+e.cents,0),monthAll=monthly.reduce((sum,e)=>sum+e.cents,0);
    const weekSpent=weeklyByType['Mercado e cozinha'];
    const monthSpent=monthly.filter(e=>asType(e)==='Mercado e cozinha').reduce((sum,e)=>sum+e.cents,0);
    return {period,weekStart,weekEnd,weekSpent,monthSpent,weeklyByType,weekAll,monthAll};
  }
  function renderFoodBudget(){
    const today=nowISO();
    const weeks=purchaseWeeksForMonth(today.slice(0,7));
    const currentWeek=sundayOf(today);
    if(!selectedPurchaseWeekManual||!weeks.some(week=>week.start===selectedPurchaseWeek)){
      selectedPurchaseWeek=weeks.some(week=>week.start===currentWeek)?currentWeek:weeks[0].start;
      selectedPurchaseWeekManual=false;
    }
    const budget=foodBudgetSnapshot(entries,today,selectedPurchaseWeek);
    $('#foodBudgetPeriod').textContent=monthLabel(budget.period);
    const shortDate=iso=>new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'});
    $('#foodWeekDates').textContent=`${shortDate(budget.weekStart)} a ${shortDate(budget.weekEnd)}`;
    const weekButtons=$('#purchaseWeekButtons');
    weekButtons.replaceChildren();
    weeks.forEach((week,index)=>{
      const button=createCell('button',null,'purchase-week-tab');
      button.type='button';
      const selected=week.start===selectedPurchaseWeek;
      button.classList.toggle('active',selected);
      button.setAttribute('aria-pressed',String(selected));
      button.setAttribute('aria-label',`${index+1}ª semana, de ${shortDate(week.start)} a ${shortDate(week.end)}`);
      const name=createCell('strong',`${index+1}ª semana`);
      const dates=createCell('small',`${shortDate(week.start)}–${shortDate(week.end)}`);
      button.append(name,dates);
      button.addEventListener('click',()=>{
        selectedPurchaseWeek=week.start;
        selectedPurchaseWeekManual=true;
        renderFoodBudget();
      });
      weekButtons.append(button);
    });
    $('#purchaseWeekTotal').textContent=money(budget.weekAll);
    $('#purchaseMonthTotal').textContent=money(budget.monthAll);
    for(const [category,id] of [['Mercado e cozinha','purchaseWeekMarket'],['Saúde','purchaseWeekHealth'],['Lanches','purchaseWeekSnacks'],['Refeição fora','purchaseWeekDining'],['Outros','purchaseWeekOther'],['Moto','purchaseWeekMoto']]){
      $('#'+id).textContent=money(budget.weeklyByType[category]);
    }
    for(const [prefix,spent,limit] of [['Week',budget.weekSpent,FOOD_WEEK_LIMIT],['Month',budget.monthSpent,FOOD_MONTH_LIMIT]]){
      $(`#food${prefix}Spent`).textContent=money(spent);
      const remaining=limit-spent,label=$(`#food${prefix}Remaining`),bar=$(`#food${prefix}Bar`);
      label.textContent=remaining>=0?`${money(remaining)} ainda disponíveis`:`${money(-remaining)} acima do limite`;
      label.classList.toggle('over-budget',remaining<0);
      bar.classList.toggle('over-budget',remaining<0);
      bar.setAttribute('aria-valuenow',String(Math.min(limit,spent)/100));
      bar.setAttribute('aria-valuetext',`${money(spent)} gastos de ${money(limit)}`);
      $(`#food${prefix}Fill`).style.width=`${Math.min(100,spent/limit*100)}%`;
    }
  }
  const cloneShopping = list => ({...list,items:list.items.map(item=>({...item}))});

  const PRODUCT_UNITS=[['','Sem unidade definida'],['kg','kg'],['g','g'],['L','L'],['ml','ml'],['un','unidade'],['dz','dúzia'],['pct','pacote']];
  const normalizeUnit=value=>PRODUCT_UNITS.some(([key])=>key===value)?value:'';
  const reportCategoryOf=value=>['Mercado','Alimentação','Mercado e cozinha'].includes(value)?'Mercado e cozinha':value==='Gasolina'?'Moto':value||'Outros gastos';
  const productNameKey=value=>String(value).trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
  const displayQty=value=>value.toLocaleString('pt-BR',{maximumFractionDigits:3});
  function normalizeProductAmount(qty,unit){
    if(unit==='g')return [qty/1000,'kg'];
    if(unit==='ml')return [qty/1000,'L'];
    if(unit==='dz')return [qty*12,'un'];
    return [qty,normalizeUnit(unit)];
  }

  // Normalização conservadora: só junta famílias conhecidas ou nomes equivalentes
  // por grafia/medida. O cadastro e o cálculo financeiro mantêm os dados originais.
  const PRODUCT_RULES=[
    [/^arroz(?: (?:branco|agulhinha|parboilizado|tipo [12]|faccio|camil|prato fino|tio joao|pilecco|urbano|solito|broto legal|namorado|pop|primor))*$/,'Arroz'],
    [/^arroz integral(?: (?:camil|tio joao|faccio|urbano|prato fino))*$/,'Arroz integral'],
    [/^feijao(?: (?:carioca|carioquinha|preto|rajado|tipo [12]|kicaldo|camil|caldao|namorado|broto legal|solito|urbano))*$/,'Feijão'],
    [/^leite(?: (?:liquido|integral|desnatado|semidesnatado|semi desnatado|uht|longa vida|piracanjuba|italac|itamb[eé]|betania|ninho|tirol|parmalat|lacta|nilza|eleg[eé]|jussara))*$/,'Leite'],
    [/^leite em po(?: (?:integral|desnatado|ninho|itamb[eé]|piracanjuba|italac))*$/,'Leite em pó'],
    [/^oleo(?: (?:de soja|soja|liza|soya|sadia|cocamar|abc|salada|coamo))*$/,'Óleo'],
    [/^oleo de girassol(?: (?:liza|salada))*$/,'Óleo de girassol'],
    [/^acucar(?: (?:cristal|refinado|uniao|da barra|caravelas|guarani|alto alegre))*$/,'Açúcar'],
    [/^ovos?(?: (?:brancos?|vermelhos?|caipiras?|grandes?|medios?|de galinha))*$/,'Ovos'],
    [/^cafe(?: (?:em po|torrado|moido|tradicional|melitta|pilao|tres coracoes|3 coracoes|marata|caboclo))*$/,'Café'],
    [/^macarrao(?: (?:espaguete|spaghetti|parafuso|penne|fettuccine|talharim|adri[aá]|renata|vilma|galo|petybon))*$/,'Macarrão'],
    [/^sal(?: (?:refinado|iodado|cisne|leb re|lebre))*$/,'Sal'],
    [/^farinha de trigo(?: (?:dona benta|rosa branca|finna|sol|venturelli))*$/,'Farinha de trigo'],
    [/^frango(?: (?:inteiro|congelado|resfriado|sadia|seara|perdigao))*$/,'Frango'],
    [/^(?:carne bovina|carne de boi)$/,'Carne bovina'],
    [/^cebolas?(?: (?:brancas?|amarelas?))?$/,'Cebola'],
    [/^alhos?$/,'Alho'],
    [/^batatas?(?: (?:inglesas?|comuns?))?$/,'Batata'],
    [/^batatas? doces?$/,'Batata-doce'],
    [/^tomates?$/,'Tomate'],
    [/^cenouras?$/,'Cenoura'],
    [/^agua(?: mineral)?$/,'Água'],
    [/^manteiga(?: (?:com sal|sem sal))*$/,'Manteiga'],
    [/^margarina(?: (?:qualy|delicia|doriana|primor))*$/,'Margarina'],
    [/^detergente(?: (?:liquido|ype|limpol|minuano))*$/,'Detergente'],
    [/^papel higienico(?: (?:neve|personal|mili|duetto))*$/,'Papel higiênico']
  ];
  // Política de exibição por família de produto (não altera os lançamentos).
  // kg/L = medida física, un/pct/cx/lata = contagem de embalagens,
  // valor = somente o subtotal financeiro.
  const SUPPLY_PACKAGE_RULES=[
    [/^alho frito(?: .+)?$/,'Alho frito','un'],
    [/^desengordurante(?: .+)?$/,'Desengordurante','un'],
    [/^desodorante(?: .+)?$/,'Desodorante','un'],
    [/^shampoo(?: .+)?$/,'Shampoo','un'],
    [/^tortinha(?:s)? marilan(?: .+)?$/,'Tortinha Marilan','un'],
    [/^leite(?: (?:liquido|integral|desnatado|semidesnatado|semi desnatado|uht|longa vida|piracanjuba|italac|itambe|betania|ninho|tirol|parmalat|lacta|nilza|eleg[e]?|jussara))*$/,'Leite','L'],
    [/^arroz integral(?: (?:camil|tio joao|faccio|urbano|prato fino))*$/,'Arroz integral','kg'],
    [/^arroz(?: (?:branco|agulhinha|parboilizado|tipo [12]|faccio|camil|prato fino|tio joao|pilecco|urbano|solito|broto legal|namorado|pop|primor))*$/,'Arroz','kg'],
    [/^feijao(?: (?:carioca|carioquinha|preto|rajado|tipo [12]|kicaldo|camil|caldao|namorado|broto legal|solito|urbano))*$/,'Feijão','kg'],
    [/^acucar(?: (?:cristal|refinado|uniao|da barra|caravelas|guarani|alto alegre))*$/,'Açúcar','kg'],
    [/^(?:farinha de )?trigo(?: (?:dona benta|rosa branca|finna|sol|venturelli))*$/,'Trigo','kg'],
    [/^achocolatado(?: .+)?$/,'Achocolatado','un'],
    [/^agua oxigenada(?: .+)?$/,'Água oxigenada','un'],
    [/^alcoo(?:l)? nobre(?: .+)?$/,'Álcool Nobre','un'],
    [/^algodao(?: .+)?$/,'Algodão','cx'],
    [/^bicarbonato de sodio(?: .+)?$/,'Bicarbonato de sódio','un'],
    [/^chocolate(?: .+)?$/,'Chocolate','un'],
    [/^moeda de chocolate(?: .+)?$/,'Moeda de chocolate','un'],
    [/^coador de cafe(?: .+)?$/,'Coador de café','un'],
    [/^copos? descartave(?:l|is)(?: .+)?$/,'Copo descartável','un'],
    [/^cup (?:noodels|noodles|noodle)(?: .+)?$/,'Cup Noodles','un'],
    [/^farinha(?: .+)?$/,'Farinha','un'],
    [/^flocao(?: .+)?$/,'Flocão','un'],
    [/^(?:folhas? de )?louro(?: .+)?$/,'Louro','un'],
    [/^lava[ -]?roupas?(?: .+)?$/,'Lava-roupas','L'],
    [/^po descolorante(?: .+)?$/,'Pó descolorante','un'],
    [/^cafe(?: .+)?$/,'Café','pct'],
    [/^oleo de girassol(?: .+)?$/,'Óleo de girassol','un'],
    [/^oleo(?: (?:de soja|soja|liza|soya|sadia|cocamar|abc|salada|coamo))*$/,'Óleo','un'],
    [/^detergente(?: .+)?$/,'Detergente','un'],
    [/^esponja(?: .+)?$/,'Esponja','un'],
    [/^fio dental(?: .+)?$/,'Fio dental','un'],
    [/^halls(?: .+)?$/,'Halls','un'],
    [/^(?:limp(?:ador|eza)?(?: perf(?:umado)?)?|limpa) coala(?: .+)?$/,'Limp Coala','un'],
    [/^lustra moveis(?: .+)?$/,'Lustra móveis','un'],
    [/^mac(?:a)?rrao(?: .+)?$/,'Macarrão','un'],
    [/^massa (?:p\/|para|pra|de) lasanha(?: .+)?$/,'Massa para lasanha','un'],
    [/^leite cond(?:ensado)?(?: .+)?$/,'Leite condensado','un'],
    [/^mistura lactea leite cond(?:ensado)?(?: .+)?$/,'Mistura láctea','un'],
    [/^molho de tomate(?: .+)?$/,'Molho de tomate','un'],
    [/^vinagre(?: .+)?$/,'Vinagre','un'],
    [/^biscoito(?: .+)?$/,'Biscoito','un'],
    [/^bolachas?(?: .+)?$/,'Bolacha','un'],
    [/^wafer(?: .+)?$/,'Wafer','un'],
    [/^passatempo(?: recheado)?(?: .+)?$/,'Passatempo recheado','un'],
    [/^milho verde(?: .+)?$/,'Milho verde','lata'],
    [/^carne moida(?: .+)?$/,'Carne moída','un'],
    [/^(?:(?:file (?:de )?)?peito de frango|file de peito)(?: .+)?$/,'Filé de peito de frango','un'],
    [/^coxa de frango(?: .+)?$/,'Coxa de frango','un'],
    [/^coxinha da asa(?: .+)?$/,'Coxinha da asa','un'],
    [/^hamburguer(?: .+)?$|^hamburger(?: .+)?$/,'Hambúrguer','un'],
    [/^linguica de frango(?: .+)?$/,'Linguiça de frango','un'],
    [/^linguica toscana(?: .+)?$/,'Linguiça toscana','un'],
    [/^lombo suino(?: .+)?$/,'Lombo suíno','un'],
    [/^oregano(?: .+)?$/,'Orégano','un'],
    [/^cebolas?(?: (?:brancas?|amarelas?|roxas?))?$/,'Cebola','valor'],
    [/^alhos?$/,'Alho','valor'],
    [/^piment(?:ao|oes)(?: .+)?$/,'Pimentão','valor'],
    [/^calabresa(?: .+)?$|^linguica calabresa(?: .+)?$/,'Calabresa','valor'],
    [/^presunto(?: .+)?$/,'Presunto','valor'],
    [/^queijo(?: .+)?$/,'Queijo','valor'],
    [/^lim(?:ao|oes)(?: .+)?$/,'Limão','valor'],
    [/^batata palha(?: .+)?$/,'Batata palha','pct'],
    [/^creme de leite(?: .+)?$/,'Creme de leite','cx'],
    [/^miojo(?: .+)?$/,'Miojo','un'],
    [/^papel toalha(?: .+)?$/,'Papel toalha','pct'],
    [/^requ[e]?ijao(?: .+)?$/,'Requeijão','un'],
    [/^sabonete(?: .+)?$/,'Sabonete','un'],
    [/^tang(?: .+)?$/,'Tang','un']
  ];
  function normalizeReportProduct(item){
    const original=String(item.name||'').trim();
    const override=String(item.reportName||'').trim();
    // Recognize one explicit package measure, not ambiguous expressions (2 x 500 g, etc.).
    const text=productNameKey(original).replace(/[()[\]]/g,' ').replace(/\s+/g,' ').trim();
    const measure=/\b(\d+(?:[.,]\d+)?)\s*(quilogramas?|quilos?|kg|gramas?|g|mililitros?|ml|litros?|l|duzias?|dz|unidades?|un|und)\b/g;
    const matches=[...text.matchAll(measure)];
    const ambiguous=/\d\s*[x×]\s*\d|\d\s*\+\s*\d/.test(text);
    let nameText=text,packageQty=null,packageUnit='';
    if(matches.length===1&&!ambiguous){
      const m=matches[0],n=Number(m[1].replace(',','.')),u=m[2];
      if(Number.isFinite(n)&&n>0&&n<=100000){
        packageQty=n;
        packageUnit=/^(kg|quil)/.test(u)?'kg':/^(g|gram)/.test(u)?'g':/^(ml|mililitro)/.test(u)?'ml':/^(l|litro)/.test(u)?'L':/^(dz|duzia)/.test(u)?'dz':'un';
        nameText=(text.slice(0,m.index)+' '+text.slice(m.index+m[0].length)).replace(/^\s*de\s+/,'').replace(/[-–—,;:]+/g,' ').replace(/\s+/g,' ').trim();
      }
    }
    const explicitUnit=normalizeUnit(item.unit);
    let [qty,unit]=normalizeProductAmount(item.qty,explicitUnit);
    // A medida física cadastrada tem prioridade. Se não houver unidade
    // cadastrada, a quantidade representa embalagens do tamanho indicado no nome.
    // Ex.: 3 unidades de leite 1 L = 3 L; 2 embalagens de 500 g = 1 kg.
    if(packageQty!==null&&(!explicitUnit||explicitUnit==='pct'||(explicitUnit==='un'&&packageUnit!=='un'))){
      [qty,unit]=normalizeProductAmount(item.qty*packageQty,packageUnit);
    }
    let name=override;
    if(!name){
      const matched=PRODUCT_RULES.find(([rule])=>rule.test(nameText));
      if(matched)name=matched[1];
      else {
        // Não perde acentos dos nomes fora do dicionário; mantém o nome original
        // caso não haja uma equivalência conhecida.
        name=original;
        if(nameText===productNameKey(original))name=original.charAt(0).toLocaleUpperCase('pt-BR')+original.slice(1);
      }
    }
    const policyKey=override?productNameKey(override):nameText;
    const supplyRule=SUPPLY_PACKAGE_RULES.find(([rule])=>rule.test(policyKey))||
      SUPPLY_PACKAGE_RULES.find(([rule])=>rule.test(nameText));
    if(supplyRule){
      const [,canonical,displayUnit]=supplyRule;
      if(!override)name=canonical;
      if(displayUnit==='valor'){
        qty=0;unit='';
      }else if(displayUnit==='kg'||displayUnit==='L'){
        if(unit!==displayUnit){
          // Apenas o feijão legado foi confirmado como 1 kg por unidade.
          if(displayUnit==='kg'&&canonical==='Feijão'&&!explicitUnit&&matches.length===0&&!ambiguous){
            qty=item.qty;unit='kg';
          }else if(displayUnit==='L'&&canonical==='Lava-roupas'&&(!explicitUnit||explicitUnit==='un'||explicitUnit==='pct')&&matches.length===0&&!ambiguous&&/^lava roupa liq qualybrill$/.test(text)){
            // Embalagem de 1 L confirmada pela família para este produto legado.
            qty=item.qty;unit='L';
          }else{qty=0;unit='';}
        }
      }else{
        if(!explicitUnit||explicitUnit==='un'||explicitUnit==='pct'){
          qty=item.qty;unit=displayUnit;
        }else{
          // Se o cadastro informa peso/volume total, só conte embalagens
          // quando o tamanho de cada uma estiver identificado no nome.
          const [total,totalUnit]=normalizeProductAmount(item.qty,explicitUnit);
          const [size,sizeUnit]=packageQty===null?[0,'']:normalizeProductAmount(packageQty,packageUnit);
          const count=size>0&&totalUnit===sizeUnit?total/size:0;
          if(count>0&&Math.abs(count-Math.round(count))<1e-8){qty=Math.round(count);unit=displayUnit;}
          else{qty=0;unit='';}
        }
      }
    }
    const eggText=productNameKey(override||original);
    if(/^(?:cartela(?:s)? de ovos?|ovos?(?: .+)?|(?:meia )?duzia de ovos?)$/.test(eggText)){
      if(!override)name='Ovos';
      if(/\bcartelas?\b/.test(eggText)&&(!explicitUnit||explicitUnit==='un'||explicitUnit==='pct')){
        qty=item.qty;unit='cartela';
      }else if(explicitUnit==='dz'){
        qty=item.qty;unit='dz';
      }else if(!explicitUnit||explicitUnit==='un'||explicitUnit==='pct'){
        if(/\bmeia duzia\b/.test(eggText)){qty=item.qty;unit='meiaDz';}
        else if(/\bduzia\b/.test(eggText)&&packageQty===null){qty=item.qty;unit='dz';}
        else if(packageQty!==null&&(packageUnit==='un'||packageUnit==='dz')){
          const eggs=packageQty*(packageUnit==='dz'?12:1);
          if(eggs===6){qty=item.qty;unit='meiaDz';}
          else if(eggs%12===0){qty=item.qty*eggs/12;unit='dz';}
          else{qty=0;unit='';}
        }else if(explicitUnit==='un'&&item.qty%6===0){
          if(item.qty%12===0){qty=item.qty/12;unit='dz';}
          else{qty=item.qty/6;unit='meiaDz';}
        }else{qty=0;unit='';}
      }else{qty=0;unit='';}
      // Cada apresentação de ovos é um produto distinto, contado em unidades.
      const eggProducts={cartela:'Cartela de ovo',dz:'Dúzia de ovo',meiaDz:'Meia dúzia de ovo'};
      if(eggProducts[unit]){name=eggProducts[unit];unit='un';}
    }
    // Padrão confirmado pela família: registros antigos "Arroz" e
    // "Arroz Faccio", sem medida nem tamanho no nome, valem 1 kg por unidade.
    // Não aplica a outras marcas, produtos, medidas explícitas ou nomes ambíguos.
    const assumedRiceKg=!explicitUnit&&matches.length===0&&!ambiguous&&
      productNameKey(name)==='arroz'&&/^(arroz|arroz faccio)$/.test(text)&&
      Number.isInteger(item.qty)&&item.qty>0;
    if(assumedRiceKg){qty=item.qty;unit='kg';}
    // Hortaliças compradas por peso: uma quantidade genérica de unidades
    // ou pacotes não permite calcular os kg. Exibir apenas o valor registrado.
    const weightProduce=['cebola','alho','batata','batata-doce','tomate','cenoura'].includes(productNameKey(name));
    if(weightProduce&&(unit==='un'||unit==='pct')){qty=0;unit='';}
    return {name:name||original,qty,unit,original,assumedRiceKg};
  }
  const reportProductMatches=(p,q)=>!q||productNameKey(p.name).includes(q)||(p.originals||[]).some(n=>productNameKey(n).includes(q));

  function reportSnapshot(records,lists,start,end){
    const seen=new Set();
    const paid=records.filter(e=>e.type==='Saída'&&e.status==='Pago'&&e.due>=start&&e.due<=end&&Number.isSafeInteger(e.cents)&&e.cents>=0&&e.id&&!seen.has(e.id)&&seen.add(e.id));
    const categoryTotals=new Map(),products=new Map(),byExpense=new Map(),linked=new Set();
    const totals={total:0,market:0,detail:0,unknown:0,mismatch:0};
    for(const list of lists){
      if(list.status!=='Finalizada'||!list.expenseId||byExpense.has(list.expenseId))continue;
      byExpense.set(list.expenseId,list);
    }
    for(const e of paid){
      const cat=reportCategoryOf(e.category);
      totals.total+=e.cents;
      if(cat==='Mercado e cozinha')totals.market+=e.cents;
      categoryTotals.set(cat,(categoryTotals.get(cat)||0)+e.cents);
      const list=byExpense.get(e.id);
      if(!list)continue;
      const items=shoppingTotals(list).bought.filter(i=>i.name.trim()&&Number.isFinite(i.qty)&&i.qty>0&&Number.isSafeInteger(i.unitCents)&&i.unitCents>=0);
      if(!items.length)continue;
      linked.add(e.id);
      let itemTotal=0;
      for(const item of items){
        const {name,qty,unit,original,assumedRiceKg}=normalizeReportProduct(item);
        const cents=Math.round(item.qty*item.unitCents);
        const key=JSON.stringify([cat,productNameKey(name),unit]);
        if(!products.has(key))products.set(key,{name,category:cat,unit,qty:0,cents:0,count:0,originals:[],purchases:[],assumedRiceCount:0,assumedRiceQty:0});
        const p=products.get(key);p.qty+=qty;p.cents+=cents;p.count++;if(!p.originals.includes(original))p.originals.push(original);if(assumedRiceKg){p.assumedRiceCount++;p.assumedRiceQty+=qty;}
        p.purchases.push({original,date:/^\d{4}-\d{2}-\d{2}$/.test(list.purchasedDate)?list.purchasedDate:e.due});
        if(!unit)totals.unknown++;
        itemTotal+=cents;
      }
      totals.detail+=itemTotal;
      if(itemTotal!==e.cents)totals.mismatch++;
    }
    const sortedProducts=[...products.values()].sort((a,b)=>b.cents-a.cents||a.name.localeCompare(b.name,'pt-BR'));
    return {...totals,categories:[...categoryTotals].sort((a,b)=>b[1]-a[1]),products:sortedProducts,unlinked:paid.filter(e=>!linked.has(e.id)).sort((a,b)=>b.due.localeCompare(a.due))};
  }


  function supplyMonthlySnapshot(records,lists,selectedMonth){
    const [year,monthNumber]=selectedMonth.split('-').map(Number);
    const end=isoLocalDate(new Date(year,monthNumber,0,12));
    const current=reportSnapshot(records,lists,selectedMonth+'-01',end),grouped=new Map();
    // Uma linha por produto e categoria, com medidas compatíveis e valores
    // de compras sem medida separados, sem duplicar qualquer subtotal.
    for(const p of current.products){
      const key=JSON.stringify([p.category,productNameKey(p.name)]);
      if(!grouped.has(key))grouped.set(key,{name:p.name,category:p.category,parts:[],cents:0,count:0,originals:[],purchases:[],assumedRiceCount:0,assumedRiceQty:0});
      const g=grouped.get(key);g.parts.push({qty:p.qty,unit:p.unit,cents:p.cents});g.cents+=p.cents;g.count+=p.count;g.assumedRiceCount+=p.assumedRiceCount;g.assumedRiceQty+=p.assumedRiceQty;
      for(const n of p.originals)if(!g.originals.includes(n))g.originals.push(n);
      g.purchases.push(...p.purchases);
    }
    // Correções informadas pela família para novembro de 2026. Não alteram
    // compras, valores, histórico nem outros meses; só o total mensal exibido.
    if(selectedMonth==='2026-11'){
      for(const g of grouped.values()){
        if(g.category!=='Mercado e cozinha')continue;
        const correction=({'batata palha':{unit:'pct',from:3,to:2},'creme de leite':{unit:'cx',from:6,to:4}})[productNameKey(g.name)];
        if(correction&&g.parts.length===1&&g.parts[0].unit===correction.unit&&g.parts[0].qty===correction.from){
          g.quantityCorrection={...correction};g.parts[0].qty=correction.to;
        }
      }
    }
    return {products:[...grouped.values()].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR',{sensitivity:'base'})||a.category.localeCompare(b.category,'pt-BR'))};
  }
  function supplyMonthlyText(product){
    const order=['cartela','dz','meiaDz'];
    const measured=product.parts.filter(p=>p.unit).sort((a,b)=>order.indexOf(a.unit)-order.indexOf(b.unit)),unmeasured=product.parts.filter(p=>!p.unit);
    const parts=measured.map(p=>supplyQty(p.qty,p.unit));
    if(unmeasured.length){
      const value=unmeasured.reduce((sum,p)=>sum+p.cents,0);
      parts.push(money(value)+(measured.length?' (sem medida)':''));
    }
    return parts.join(' + ');
  }

  const blankShoppingItem = () => ({id:makeId(),name:'',reportName:'',qty:1,unit:'',unitCents:null,bought:true});
  function shoppingTotals(list){
    const named=list.items.filter(item=>item.name.trim());
    // Preserve a contabilidade das compras finalizadas antes da remoção da antiga marcação.
    const bought=list.status==='Finalizada'&&named.some(item=>item.bought)?named.filter(item=>item.bought):named;
    const sub=item=>Math.round(item.qty*item.unitCents);
    const actual=bought.reduce((sum,item)=>sum+(item.unitCents===null?0:sub(item)),0);
    return {named,bought,estimated:actual,actual};
  }
  function shoppingChanged(){
    shoppingDirty=true;shoppingRevision++;
    $('#shoppingSavedStatus').textContent='Alterações ainda não salvas';
    $('#shoppingSavedStatus').classList.add('unsaved');
    updateShoppingTotals();
  }
  function shoppingNewList(){
    if(shoppingSaving)return false;
    if(shoppingDirty&&!confirm('Descartar as alterações não salvas da compra atual?'))return false;
    shoppingDraft={row:null,id:makeId(),title:'Compra no mercado',date:nowISO(),status:'Planejada',items:[blankShoppingItem()],expenseId:'',updated:'',createdBy:profile?.email||'',payer:isYashaAccount()?'Yasha':'Crispim',payment:'',purchasedDate:nowISO(),category:'Mercado e cozinha'};
    // Abrir o formulário vazio não equivale a alterar uma compra.
    shoppingEditingFinalized=false;shoppingEditSnapshot=null;
    shoppingDirty=false;shoppingRevision++;
    shoppingView='new';renderShopping();
    if(page==='shopping'){navigateTo('shopping','shopping-new');$('#shoppingTitle').focus();$('#shoppingTitle').select();}
    return true;
  }
  function shoppingOpenNew(){
    if(shoppingSaving)return false;
    // Voltar pelo submenu deve preservar o rascunho em andamento, sem descartá-lo.
    if(shoppingDraft&&!shoppingEditingFinalized&&!shoppingDraft.row&&shoppingDraft.status!=='Finalizada'){
      shoppingView='new';
      if(page==='shopping')navigateTo('shopping','shopping-new');
      return true;
    }
    return shoppingNewList();
  }
  function shoppingSelect(id){
    if(shoppingSaving||shoppingDraft?.id===id)return;
    if(shoppingDirty&&!confirm('Descartar as alterações não salvas da compra atual?'))return;
    const found=shoppingLists.find(list=>list.id===id);if(!found)return;
    shoppingDraft=cloneShopping(found);shoppingDirty=false;shoppingEditingFinalized=false;shoppingEditSnapshot=null;shoppingView='history';renderShopping();
    if(page==='shopping')navigateTo('shopping','shopping-history');
  }
  function shoppingStartEdit(){
  if(!shoppingDraft||shoppingSaving||shoppingDraft.status!=='Finalizada')return;
  const original=shoppingLists.find(item=>item.id===shoppingDraft.id);
  if(!original)return toast('Compra não encontrada. Atualize o histórico.',true);
  shoppingEditSnapshot=cloneShopping(original);
  shoppingDraft=cloneShopping(original);
  // Ignorar itens históricos que não integraram o valor já lançado.
  shoppingDraft.items=shoppingTotals(original).bought.map(item=>({...item,bought:true}));
  if(!shoppingDraft.items.length)shoppingDraft.items=[blankShoppingItem()];
  shoppingEditingFinalized=true;shoppingDirty=false;shoppingRevision++;
  shoppingView='history';renderShopping();
  $('#shoppingTitle').focus();
  toast('Edição ativada. Ao salvar, a despesa original também será atualizada.');
}
  function shoppingCancelEdit(){
  if(!shoppingEditingFinalized||shoppingSaving)return;
  if(shoppingDirty&&!confirm('Descartar as alterações desta compra?'))return;
  const original=shoppingLists.find(item=>item.id===shoppingDraft?.id);
  shoppingDraft=original?cloneShopping(original):null;
  shoppingEditingFinalized=false;shoppingEditSnapshot=null;shoppingDirty=false;shoppingRevision++;
  renderShopping();
}
  function shoppingDuplicate(){
    if(!shoppingDraft||shoppingSaving)return;
    if(shoppingDirty&&!confirm('Reutilizar os produtos? As alterações não salvas da compra atual serão descartadas.'))return;
    shoppingDraft={...cloneShopping(shoppingDraft),id:makeId(),row:null,title:`${shoppingDraft.title.replace(/\s*\(cópia\)$/i,'').slice(0,89)} (cópia)`,date:nowISO(),status:'Planejada',expenseId:'',createdBy:profile?.email||'',updated:'',payer:isYashaAccount()?'Yasha':'Crispim',payment:'',purchasedDate:nowISO(),items:shoppingDraft.items.filter(item=>item.name.trim()).map(item=>({...item,id:makeId(),bought:true}))};
    if(!shoppingDraft.items.length)shoppingDraft.items.push(blankShoppingItem());
    shoppingEditingFinalized=false;shoppingEditSnapshot=null;
    shoppingDirty=true;shoppingRevision++;shoppingView='new';renderShopping();
    if(page==='shopping')navigateTo('shopping','shopping-new');
    toast('Novo registro criado com os produtos da compra anterior. Confira os valores e salve.');
  }
  function shoppingRow(list){return [list.id,list.title,list.date,list.status,JSON.stringify(list.items),list.expenseId||'',list.updated||new Date().toISOString(),list.createdBy||profile.email,list.payer||'',list.payment||'',list.purchasedDate||'',normalizePurchaseType(list.category)];}
  function validateShopping(list){
    if(!list||!list.title.trim()||list.title.length>100||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(list.date))throw Error('Informe a identificação da compra e a data do cadastro.');
    if(!PURCHASE_TYPES.includes(list.category))throw Error('Selecione um tipo de compra válido.');
    if(list.items.length>100)throw Error('Cada compra permite até 100 produtos. Crie outro registro para os demais.');
    for(const item of list.items){
      if(!item.name.trim())continue;
      if(item.name.length>120||String(item.reportName||'').length>120||!Number.isFinite(item.qty)||item.qty<=0||item.qty>100000||item.unitCents!==null&&(!Number.isSafeInteger(item.unitCents)||item.unitCents<0||item.unitCents>1000000000))throw Error(`Confira a quantidade e o preço de "${item.name}".`);
    }
    if(JSON.stringify(list.items).length>45000)throw Error('Muitos produtos neste registro. Divida-os em duas compras.');
  }
  async function shoppingSave(silent=false){
    if(!shoppingDraft||shoppingSaving)return false;
    if(shoppingDraft.status==='Finalizada')throw Error('Uma compra registrada não pode ser alterada nesta tela. Reutilize os produtos em um novo registro.');
    const list=cloneShopping(shoppingDraft);list.title=$('#shoppingTitle').value.trim();list.date=$('#shoppingDate').value;
    list.payer=$('#shoppingPayer').value;list.payment=$('#shoppingPayment').value;list.purchasedDate=$('#shoppingPurchaseDate').value;list.category=$('#shoppingCategory').value;
    list.items=list.items.filter(item=>item.name.trim()).map(item=>({...item,bought:true}));validateShopping(list);
    list.updated=new Date().toISOString();shoppingSaving=true;
    const revision=shoppingRevision;
    $('#shoppingSave').disabled=true;$('#shoppingSave').textContent='Salvando…';
    try{
      let row=list.row;
      if(!row){
        // Se a resposta de uma gravação anterior se perdeu, a ID permite recuperar sua linha.
        const existing=await googleRequest(`${shoppingRangeURL('A2:A')}?valueRenderOption=UNFORMATTED_VALUE`);
        const found=(existing.values||[]).findIndex(values=>String(values[0]||'')===list.id);
        if(found>=0)row=found+2;
      }
      if(row){
        const current=await googleRequest(`${shoppingRangeURL(`A${row}:L${row}`)}?valueRenderOption=UNFORMATTED_VALUE`);
        const currentData=current.values?.[0];
        if(!currentData||String(currentData[0])!==list.id)throw Error('Este registro mudou de posição na planilha. Atualize as compras antes de salvar.');
        if(String(currentData[3]||'')==='Finalizada'||String(currentData[5]||''))throw Error('Esta compra já foi registrada em outro dispositivo. Atualize as compras.');
        if(list.row&&String(currentData[6]||'')!==String(shoppingDraft.updated||''))throw Error('Esta compra foi alterada em outro dispositivo. Atualize os registros para não sobrescrever os dados da família.');
        await googleRequest(`${shoppingRangeURL(`A${row}:L${row}`)}?valueInputOption=RAW`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({majorDimension:'ROWS',values:[shoppingRow(list)]})});
      }else{
        const response=await googleRequest(`${shoppingRangeURL('A:L')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({majorDimension:'ROWS',values:[shoppingRow(list)]})});
        const match=String(response?.updates?.updatedRange||'').match(/![A-Z]+(\d+):/);if(!match)throw Error('O registro foi enviado, mas não foi possível confirmar a linha. Atualize antes de tentar novamente.');
        row=Number(match[1]);
      }
      list.row=row;
      const existingIndex=shoppingLists.findIndex(item=>item.id===list.id);
      if(existingIndex>=0)shoppingLists[existingIndex]=cloneShopping(list);else shoppingLists.unshift(cloneShopping(list));
      shoppingLists.sort((a,b)=>b.updated.localeCompare(a.updated));
      if(shoppingDraft?.id===list.id){
        shoppingDraft.row=row;shoppingDraft.updated=list.updated;
        if(shoppingRevision===revision){shoppingDraft=cloneShopping(list);shoppingDirty=false;}
      }
      renderShopping();if(!silent)toast('Produtos salvos na Planilha Google. Para contabilizar o gasto, registre a compra nas finanças.');return true;
    }catch(error){if(!silent)toast(error.message||'Não foi possível salvar os produtos.',true);throw error;}
    finally{shoppingSaving=false;$('#shoppingSave').disabled=false;$('#shoppingSave').textContent='Salvar produtos';}
  }
  async function shoppingSaveCompleted(){
  if(!shoppingEditingFinalized||!shoppingDraft||shoppingSaving)return;
  if(!shoppingDirty){toast('Nenhuma alteração para salvar.');return;}
  const original=shoppingEditSnapshot;
  const list=cloneShopping(shoppingDraft);
  list.title=$('#shoppingTitle').value.trim();
  list.payer=$('#shoppingPayer').value;
  list.payment=$('#shoppingPayment').value;
  list.purchasedDate=$('#shoppingPurchaseDate').value;
  list.category=$('#shoppingCategory').value;
  list.items=list.items.filter(item=>item.name.trim()).map(item=>({...item,bought:true}));
  try{
    validateShopping(list);
    const {bought,actual}=shoppingTotals(list);
    if(!original||original.id!==list.id||original.status!=='Finalizada'||!original.expenseId||!Number.isInteger(list.row))throw Error('A compra não possui uma despesa vinculada válida. Não é seguro alterá-la automaticamente.');
    if(!bought.length||bought.some(item=>item.unitCents===null||!Number.isSafeInteger(item.unitCents)||!Number.isFinite(item.qty)||item.qty<=0))throw Error('Informe nome, quantidade e preço de cada produto comprado.');
    if(!Number.isSafeInteger(actual)||actual<=0||actual>100000000000)throw Error('Confira os valores. O total precisa ser maior que zero.');
    if(!['Crispim','Yasha','Ambos'].includes(list.payer)||!list.payment||!/^\d{4}-\d{2}-\d{2}$/.test(list.purchasedDate))throw Error('Confira quem pagou, a forma de pagamento e a data da compra.');
    const previous=entries.find(entry=>entry.id===original.expenseId);
    if(!previous)throw Error('A despesa vinculada não foi encontrada no extrato. Atualize a página antes de editar.');
    if(!confirm(`Salvar as alterações de "${list.title}"?\n\nValor anterior no financeiro: ${money(previous.cents)}\nNovo total da compra: ${money(actual)}\n\nA despesa EXISTENTE será atualizada, sem criar outro gasto.`))return;
    shoppingSaving=true;renderShopping();
    await loadSheetTabId();
    if(shoppingSheetTabId===null)throw Error('A aba ListasCompras não está disponível.');
    const [liveListResponse,liveEntriesResponse]=await Promise.all([
      googleRequest(`${shoppingRangeURL(`A${list.row}:L${list.row}`)}?valueRenderOption=UNFORMATTED_VALUE`),
      googleRequest(`${rangeURL('A2:S')}?valueRenderOption=UNFORMATTED_VALUE`)
    ]);
    const liveList=liveListResponse.values?.[0];
    if(!liveList||String(liveList[0]||'')!==original.id||String(liveList[3]||'')!=='Finalizada'||String(liveList[5]||'')!==original.expenseId)throw Error('O registro da compra mudou. Atualize o histórico antes de salvar.');
    if(String(liveList[6]||'')!==String(original.updated||''))throw Error('Esta compra foi alterada em outro dispositivo. Atualize o histórico para evitar sobrescrita.');
    if(normalizePurchaseType(String(liveList[11]||''))!==normalizePurchaseType(original.category))throw Error('O tipo da compra foi alterado em outro dispositivo. Atualize o histórico antes de salvar.');
    for(const column of [1,2,8,9,10]){
      const expected=shoppingRow(original)[column];
      if(String(liveList[column]??'')!==String(expected??''))throw Error('Esta compra foi modificada fora do site. Atualize o histórico antes de editar.');
    }
    // Compras antigas podem ter JSON sem IDs ou com campos em outra ordem.
    // Compare os produtos, não a representação literal do arquivo.
    const fingerprint=items=>JSON.stringify(items.map(item=>[item.name,String(item.reportName||'').trim(),Number(item.qty),normalizeUnit(item.unit),item.unitCents===null?null:Number(item.unitCents),Boolean(item.bought)]));
    if(fingerprint(parseShoppingList(liveList,list.row-2).items)!==fingerprint(original.items))throw Error('Os produtos foram alterados em outro dispositivo. Atualize o histórico antes de salvar.');
    const matches=(liveEntriesResponse.values||[]).map((row,index)=>({row,rowNumber:index+2})).filter(value=>String(value.row[0]||'')===original.expenseId);
    if(matches.length!==1)throw Error('Não foi possível localizar uma única despesa vinculada. Nenhuma alteração foi salva.');
    const {row:liveExpense,rowNumber}=matches[0];
    if(String(liveExpense[2]||'')!=='Saída'||String(liveExpense[3]||'')!==previous.category)throw Error('A despesa vinculada foi modificada. Confira o extrato antes de editar a compra.');
    if(Math.round(Number(liveExpense[4]||0)*100)!==previous.cents||String(liveExpense[1]||'')!==previous.description||String(liveExpense[6]||'')!==previous.due||String(liveExpense[14]||'')!==previous.payer||String(liveExpense[15]||'')!==previous.payment||String(liveExpense[18]||'')!==previous.quantity||String(liveExpense[7]||'')!==previous.status)throw Error('A despesa foi modificada em outro dispositivo. Atualize o site antes de salvar.');
    list.updated=new Date().toISOString();
    const line=rowNumber-1;
    const patch=(startColumnIndex,values)=>({updateCells:{range:{sheetId:sheetTabId,startRowIndex:line,endRowIndex:line+1,startColumnIndex,endColumnIndex:startColumnIndex+values.length},rows:[{values:values.map(sheetCell)}],fields:'userEnteredValue'}});
    const requests=[
      {updateCells:{range:{sheetId:shoppingSheetTabId,startRowIndex:list.row-1,endRowIndex:list.row,startColumnIndex:0,endColumnIndex:12},rows:[{values:shoppingRow(list).map(sheetCell)}],fields:'userEnteredValue'}},
      patch(1,[`Compra — ${list.title}`]),
      patch(3,[list.category]),
      patch(4,[actual/100]),
      patch(6,[list.purchasedDate]),
      patch(14,[list.payer,list.payment]),
      patch(18,[`${bought.length} ${bought.length===1?'item':'itens'}`])
    ];
    await googleRequest(`${API}/${encodeURIComponent(CONFIG.SPREADSHEET_ID)}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests})});
    shoppingEditingFinalized=false;shoppingEditSnapshot=null;shoppingDirty=false;
    shoppingDraft=cloneShopping(list);
    const idx=shoppingLists.findIndex(item=>item.id===list.id);
    if(idx>=0)shoppingLists[idx]=cloneShopping(list);
    try{await Promise.all([loadRows(),loadShoppingLists()]);}catch(refreshError){console.warn('Atualização feita, mas a leitura falhou:',refreshError.message);}
    toast(`Compra atualizada! Total corrigido para ${money(actual)}, sem duplicar despesas.`);
  }catch(error){
    toast(error.message||'Não foi possível alterar a compra.',true);
  }finally{
    shoppingSaving=false;
    if(shoppingDraft)renderShopping();
  }
}
  function updateShoppingTotals(){
    if(!shoppingDraft)return;
    const {bought,actual}=shoppingTotals(shoppingDraft);
    $('#shoppingProgress').textContent=`${bought.length} ${bought.length===1?'produto':'produtos'}`;
    $('#shoppingActual').textContent=money(actual);
    $('#shoppingFinish').disabled=shoppingSaving||shoppingDraft.status==='Finalizada'||!bought.length;
  }
  function shoppingRenderItems(){
    const list=shoppingDraft,locked=shoppingSaving||(list.status==='Finalizada'&&!shoppingEditingFinalized),container=$('#shoppingItems');container.replaceChildren();
    const items=locked?shoppingTotals(list).bought:list.items;
    for(const item of items){
      const row=createCell('div',null,'shopping-item');
      const name=createCell('input');name.type='text';name.placeholder='Ex.: Arroz';name.maxLength=120;name.value=item.name;name.disabled=locked;name.setAttribute('aria-label','Nome do produto');name.addEventListener('input',()=>{item.name=name.value;shoppingChanged();});
      const qty=createCell('input');qty.type='number';qty.min='0.001';qty.max='100000';qty.step='0.001';qty.inputMode='decimal';qty.value=String(item.qty);qty.disabled=locked;qty.setAttribute('aria-label','Quantidade');
      const unit=createCell('select');unit.setAttribute('aria-label','Unidade de medida');unit.disabled=locked;
      PRODUCT_UNITS.forEach(([value,label])=>unit.add(new Option(label,value)));unit.value=normalizeUnit(item.unit);
      unit.addEventListener('change',()=>{item.unit=unit.value;shoppingChanged();});
      const price=prepareBRLField(createCell('input'));price.value=item.unitCents===null?'':money(item.unitCents);price.disabled=locked;price.setAttribute('aria-label','Preço unitário em reais');
      const sub=createCell('strong','—','shopping-item-subtotal');
      function recalc(){const cents=item.unitCents===null?null:Math.round(item.qty*item.unitCents);sub.textContent=cents===null||!Number.isFinite(cents)?'—':money(cents);shoppingChanged();}
      qty.addEventListener('input',()=>{item.qty=Number(qty.value);recalc();});
      price.addEventListener('input',()=>{const cents=parseBRLCents(price.value);item.unitCents=Number.isSafeInteger(cents)&&cents>=0?cents:null;if(cents!==null&&!Number.isSafeInteger(cents))price.classList.add('money-invalid');recalc();});
      sub.textContent=item.unitCents===null?'—':money(Math.round(item.qty*item.unitCents));
      const remove=createCell('button','×','shopping-remove');remove.type='button';remove.title='Remover produto';remove.setAttribute('aria-label',`Remover ${item.name||'produto'}`);remove.disabled=locked;
      remove.addEventListener('click',()=>{list.items=list.items.filter(i=>i.id!==item.id);shoppingRenderItems();shoppingChanged();});
      row.append(name,qty,unit,price,sub,remove);
      const aliasLabel=createCell('label',null,'shopping-report-alias'),alias=createCell('input');
      alias.type='text';alias.maxLength=120;alias.value=item.reportName||'';alias.disabled=locked;alias.setAttribute('aria-label','Nome no relatório (opcional)');
      const preview=createCell('small');
      function updateAliasPreview(){const normalized=normalizeReportProduct(item);alias.placeholder=normalized.name||'Identificação automática';preview.textContent=item.name.trim()?'Relatório: '+normalized.name+' · '+supplyQty(normalized.qty,normalized.unit):'Deixe em branco para identificação automática.';}
      alias.addEventListener('input',()=>{item.reportName=alias.value.trim();updateAliasPreview();shoppingChanged();});
      name.addEventListener('input',updateAliasPreview);qty.addEventListener('input',updateAliasPreview);unit.addEventListener('change',updateAliasPreview);
      aliasLabel.append(createCell('span','Nome no relatório (opcional)'),alias,preview);row.append(aliasLabel);updateAliasPreview();
      container.append(row);
    }
    if(!list.items.length)container.append(createCell('p','Nenhum produto informado. Adicione um item desta compra.','shopping-no-items'));
    updateShoppingTotals();
  }
  function shoppingNumpadEnter(event){
    if(event.code!=='NumpadEnter'||event.key!=='Enter'||event.repeat||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    if(page!=='shopping'||(shoppingView!=='new'&&!shoppingEditingFinalized)||!shoppingDraft||(shoppingDraft.status==='Finalizada'&&!shoppingEditingFinalized)||shoppingSaving)return;
    // Só durante a edição da compra; selects e botões mantêm a ação habitual do Enter.
    if(!event.target?.closest?.('#shoppingWorkspace')||event.target.closest('button,select,a,textarea,[contenteditable="true"]'))return;
    event.preventDefault();
    $('#shoppingAddItem').click();
  }
  function renderShopping(){
    $('#shoppingOpenCount').textContent=String(shoppingLists.filter(l=>l.status!=='Finalizada').length);
    $('#shoppingPendingCount').textContent=String(shoppingLists.filter(l=>l.status!=='Finalizada').reduce((sum,l)=>sum+l.items.filter(i=>i.name.trim()).length,0));
    $('#shoppingFinishedCount').textContent=String(shoppingLists.filter(l=>l.status==='Finalizada').length);
    $('#shoppingListCount').textContent=`${shoppingLists.length} ${shoppingLists.length===1?'compra':'compras'}`;
    const rail=$('#shoppingListCards');rail.replaceChildren();
    if(!shoppingLists.length)rail.append(createCell('p','Nenhuma compra cadastrada ainda.','shopping-rail-empty'));
    for(const list of shoppingLists){
      const {named,bought,estimated}=shoppingTotals(list),button=createCell('button',null,`shopping-list-card${shoppingDraft?.id===list.id?' selected':''}`);button.type='button';
      const title=createCell('strong',list.title),badge=createCell('span',list.status==='Finalizada'?'✓ Registrada':`${named.length} ${named.length===1?'produto':'produtos'}`,'shopping-list-badge');
      const meta=createCell('small',`${normalizePurchaseType(list.category)} · ${dateLabel(list.status==='Finalizada'?(list.purchasedDate||list.date):list.date)} · ${money(estimated)}`);
      button.append(title,badge,meta);button.addEventListener('click',()=>shoppingSelect(list.id));rail.append(button);
    }
    $('#shoppingEmpty').classList.toggle('hidden',Boolean(shoppingDraft));$('#shoppingWorkspace').classList.toggle('hidden',!shoppingDraft);
    if(!shoppingDraft)return;
    const list=shoppingDraft,editing=shoppingEditingFinalized&&list.status==='Finalizada',locked=shoppingSaving||(list.status==='Finalizada'&&!editing);
    $('#shoppingTitle').value=list.title;$('#shoppingDate').value=list.date;$('#shoppingCategory').value=normalizePurchaseType(list.category);$('#shoppingPayer').value=list.payer||'';
    $('#shoppingPayment').value=list.payment||'';$('#shoppingPurchaseDate').value=list.purchasedDate||nowISO();
    for(const id of ['shoppingTitle','shoppingDate','shoppingCategory','shoppingPayer','shoppingPayment','shoppingPurchaseDate'])$(`#${id}`).disabled=locked||(id==='shoppingDate'&&list.status==='Finalizada');
  $('#shoppingAddItem').disabled=locked;$('#shoppingSave').disabled=locked;$('#shoppingFinish').disabled=locked||editing;
  $('#shoppingDuplicate').disabled=shoppingSaving;
  $('#shoppingEdit').classList.toggle('hidden',list.status!=='Finalizada'||editing);
  $('#shoppingEdit').disabled=shoppingSaving;
  $('#shoppingCancelEdit').classList.toggle('hidden',!editing);
  $('#shoppingCancelEdit').disabled=shoppingSaving;
  $('#shoppingSave').classList.toggle('hidden',list.status==='Finalizada'&&!editing);
  $('#shoppingSave').textContent=editing?'✓ Salvar alterações':'Salvar produtos';
  $('#shoppingFinish').classList.toggle('hidden',list.status==='Finalizada');
  $('#shoppingCheckoutTitle').textContent=editing?'Atualizar a despesa da compra':'Registrar a despesa da compra';
  $('#shoppingCheckoutHelp').textContent=editing?'Os dados e valores serão atualizados na compra e na despesa original, sem duplicar lançamentos.':list.status==='Finalizada'?'Esta compra já foi contabilizada e pode ser editada pelo botão abaixo.':'Confirme quem pagou e a data da compra já realizada. Todos os produtos informados formarão uma única despesa.';
  $('#shoppingSavedStatus').textContent=editing?(shoppingDirty?'Alterações ainda não salvas':'Editando compra registrada'):locked?'✓ Compra lançada nas finanças':shoppingDirty?'Alterações ainda não salvas':!list.row?'Nova compra pronta para preencher':'✓ Produtos salvos no Google';
  $('#shoppingSavedStatus').classList.toggle('unsaved',shoppingDirty&&!locked);
  $('#shoppingFinish').textContent=list.status==='Finalizada'?'✓ Compra já registrada':'✓ Registrar compra nas finanças';
    shoppingRenderItems();
  }
  async function shoppingFinish(){
    if(!shoppingDraft||shoppingSaving||shoppingDraft.status==='Finalizada')return;
    try{
      // Salvar confirma a linha real da lista antes de preparar a transação da compra.
      if(shoppingDirty||!shoppingDraft.row||shoppingDraft.items.some(item=>item.name.trim()&&!item.bought))await shoppingSave(true);
      const list=cloneShopping(shoppingDraft),{bought,actual}=shoppingTotals(list);
      if(!bought.length)throw Error('Informe pelo menos um produto desta compra.');
      if(bought.some(item=>!normalizeUnit(item.unit)))throw Error('Selecione a unidade de medida de todos os produtos antes de registrar a compra.');
      if(bought.some(item=>item.unitCents===null||!Number.isFinite(item.unitCents)||!Number.isFinite(item.qty)||item.qty<=0))throw Error('Preencha a quantidade e o preço de todos os produtos da compra.');
      if(!Number.isSafeInteger(actual)||actual<=0||actual>100000000000)throw Error('Confira os preços. O total precisa ser maior que zero.');
      if(!list.payer||!list.payment||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(list.purchasedDate))throw Error('Informe quem pagou, a forma de pagamento e a data da compra.');
      if(!confirm(`Registrar a compra "${list.title}" nas finanças?\n\n${bought.length} produtos adquiridos\nTotal pago: ${money(actual)}\n\nSerá criado UM lançamento de despesa. Depois, os produtos ficarão apenas para consulta.`))return;
      shoppingSaving=true;$('#shoppingFinish').disabled=true;$('#shoppingSave').disabled=true;
      await loadSheetTabId();
      // Revalidar os IDs diretamente na planilha impede repetição por atualização de página/reenvio.
      const [liveLists,liveExpenses]=await Promise.all([
        googleRequest(`${shoppingRangeURL(`A${list.row}:L${list.row}`)}?valueRenderOption=UNFORMATTED_VALUE`),
        googleRequest(`${rangeURL('A2:A')}?valueRenderOption=UNFORMATTED_VALUE`)
      ]);
      const live=liveLists.values?.[0];
      if(!live||String(live[0])!==list.id||String(live[3])==='Finalizada'||String(live[5]||''))throw Error('Esta lista já foi finalizada ou mudou no Google. Atualize as listas antes de continuar.');
      const expenseId=`compra-${list.id}`;
      if((liveExpenses.values||[]).some(values=>String(values[0])===expenseId))throw Error('Esta compra já tem um lançamento. Atualize a página para evitar duplicação.');
      const timestamp=new Date().toISOString(),record=[expenseId,`Compra — ${list.title}`,'Saída',list.category,actual/100,nowISO(),list.purchasedDate,'Pago','','','','Não',profile.email,timestamp,list.payer,list.payment,'Casa','',`${bought.length} ${bought.length===1?'item':'itens'}`];
      const finished={...list,status:'Finalizada',expenseId,updated:timestamp};
      const requests=[
        {appendCells:{sheetId:sheetTabId,rows:[{values:record.map(sheetCell)}],fields:'userEnteredValue'}},
        {updateCells:{range:{sheetId:shoppingSheetTabId,startRowIndex:list.row-1,endRowIndex:list.row,startColumnIndex:0,endColumnIndex:12},rows:[{values:shoppingRow(finished).map(sheetCell)}],fields:'userEnteredValue'}}
      ];
      await googleRequest(`${API}/${encodeURIComponent(CONFIG.SPREADSHEET_ID)}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests})});
      shoppingDraft=cloneShopping(finished);shoppingDirty=false;
      const idx=shoppingLists.findIndex(l=>l.id===list.id);if(idx>=0)shoppingLists[idx]=cloneShopping(finished);
      await loadRows();shoppingView='history';renderShopping();
      if(page==='shopping')navigateTo('shopping','shopping-history');
      toast(`Compra registrada! ${money(actual)} lançado em uma única despesa.`);
    }catch(error){toast(error.message||'Não foi possível finalizar a compra.',true);}
    finally{shoppingSaving=false;if(shoppingDraft)renderShopping();}
  }
  function renderInstallments(){
    const all=entries.filter(e=>e.installments>1),groups=new Map();
    for(const entry of all){const key=entry.group||entry.id;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(entry);}
    $('#plansCount').textContent=String(groups.size);
    $('#plansRemaining').textContent=money(all.filter(e=>e.status==='Pendente').reduce((sum,e)=>sum+e.cents,0));
    $('#plansThisMonth').textContent=money(all.filter(e=>e.status==='Pendente'&&e.due.startsWith(month)).reduce((sum,e)=>sum+e.cents,0));
    const container=$('#installmentCards');container.replaceChildren();
    if(!groups.size){emptyFeature(container,'Nenhuma compra parcelada ainda','Cadastre sua primeira compra em parcelas para acompanhar cada vencimento.','＋ Cadastrar parcelamento',newInstallment);return;}
    const plans=[...groups.values()].map(rows=>{
      rows.sort((a,b)=>a.installment-b.installment||a.due.localeCompare(b.due));
      return {rows,next:rows.filter(e=>e.status==='Pendente').sort((a,b)=>a.due.localeCompare(b.due))[0]};
    }).sort((a,b)=>(a.next?.due||'9999').localeCompare(b.next?.due||'9999'));
    for(const {rows,next} of plans){
      const first=rows[0],done=rows.filter(e=>e.status!=='Pendente').length,total=rows.reduce((sum,e)=>sum+e.cents,0),remaining=rows.filter(e=>e.status==='Pendente').reduce((sum,e)=>sum+e.cents,0);
      const card=createCell('article',null,'plan-card'),header=createCell('div',null,'plan-header'),heading=createCell('div',null,'plan-heading');
      heading.append(createCell('span',first.category,'plan-category'),createCell('h3',first.description));
      header.append(heading,createCell('span',done===rows.length?'Concluído':`${done} de ${rows.length} concluídas`,'plan-badge'));card.append(header);
      const amounts=createCell('div',null,'plan-amounts');
      const totalBox=createCell('div');totalBox.append(createCell('small','TOTAL DA COMPRA'),createCell('strong',money(total)));
      const remainingBox=createCell('div');remainingBox.append(createCell('small','AINDA EM ABERTO'),createCell('strong',money(remaining)));
      amounts.append(totalBox,remainingBox);card.append(amounts);
      const track=createCell('div',null,'plan-track'),fill=createCell('span');fill.style.width=`${done/rows.length*100}%`;track.append(fill);card.append(track);
      card.append(createCell('p',next?`Próximo vencimento: ${dateLabel(next.due)} · ${money(next.cents)}`:'Todas as parcelas estão concluídas.','plan-next'));
      const details=createCell('details',null,'plan-details'),summary=createCell('summary',`Ver todas as parcelas (${rows.length})`);details.append(summary);
      const list=createCell('div',null,'plan-rows');
      for(const item of rows){
        const line=createCell('div',null,'plan-row'),info=createCell('div');
        info.append(createCell('strong',`Parcela ${item.installment || '—'} · ${money(item.cents)}`),createCell('small',dateLabel(item.due)));
        const badge=createCell('span',item.status,item.status==='Pendente'?'mini-state pending':'mini-state paid');
        const button=createCell('button',item.status==='Pendente'?'Confirmar':'Desfazer','mini-action');button.type='button';button.addEventListener('click',()=>setStatus(item.id));
        line.append(info,badge,button);list.append(line);
      }
      details.append(list);card.append(details);container.append(card);
    }
  }
  function renderRecurring(){
    const billCategories=new Set(['Contas','Aluguel','Energia','Água','Internet']);
    const bills=entries.filter(e=>e.type==='Saída'&&e.due.startsWith(month)&&(e.recurring||billCategories.has(e.category))).sort((a,b)=>a.due.localeCompare(b.due));
    const pending=bills.filter(e=>e.status==='Pendente');
    $('#billsCount').textContent=String(bills.length);
    $('#billsTotal').textContent=money(bills.reduce((sum,e)=>sum+e.cents,0));
    $('#billsPending').textContent=money(pending.reduce((sum,e)=>sum+e.cents,0));
    const container=$('#fixedBills');container.replaceChildren();
    if(!bills.length){emptyFeature(container,'Nenhuma conta fixa neste mês','Adicione aluguel, luz ou outra conta recorrente. Os vencimentos futuros serão organizados automaticamente.','＋ Adicionar conta fixa',newRecurring);return;}
    for(const bill of bills){
      const card=createCell('article',null,`bill-card ${bill.status==='Pendente'?'unpaid':'settled'}`),icon=createCell('div','▤','bill-icon'),info=createCell('div',null,'bill-info');
      info.append(createCell('small',`${bill.category} · ${bill.recurring?'Recorrente':'Registrada no mês'} · ${dateLabel(bill.due)}`),createCell('strong',bill.description),createCell('span',bill.status==='Pendente'?'Aguardando pagamento':'Pagamento confirmado'));
      const amount=createCell('strong',money(bill.cents),'bill-amount'),actions=createCell('div',null,'bill-actions');
      const status=createCell('button',bill.status==='Pendente'?'✓ Marcar como pago':'↶ Desfazer','bill-status');status.type='button';status.addEventListener('click',()=>setStatus(bill.id));
      const edit=createCell('button','Editar','bill-edit');edit.type='button';edit.addEventListener('click',()=>openModal(bill.type,bill.id));
      actions.append(status,edit);card.append(icon,info,amount,actions);container.append(card);
    }
  }
  const reducedMotion=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches===true;
  const navTheme = {
    reports:['#42583b','#e4d7ac'],overview:['#42583b','#e4d7ac'],entries:['#244c61','#86dafa'],shopping:['#235246','#a6f7d7'],
    installments:['#493c62','#d7a8ff'],recurring:['#554330','#ffd29a'],personal:['#553a54','#f6bbdf']
  };
  const routeLabels={
    reports:['▥','Relatórios'],overview:['◫','Visão geral'],entries:['≡','Lançamentos'],shopping:['🛒','Registrar compras'],
    installments:['▦','Parcelamentos'],recurring:['◷','Contas fixas'],personal:['♡','Gastos pessoais']
  };
  const routeNavKeys={reports:'reports',overview:'overview',entries:'accounts',shopping:'shopping',installments:'installments',recurring:'recurring',personal:'personal'};
  const navKeyGroups={accounts:'accounts',installments:'accounts',recurring:'accounts',personal:'accounts',shopping:'shopping','shopping-new':'shopping','shopping-history':'shopping'};
  function openNavGroup(name){
    document.querySelectorAll('#nav .nav-group').forEach(group=>{
      const open=group.dataset.group===name;
      group.classList.toggle('open',open);
      group.querySelector('.nav-parent')?.setAttribute('aria-expanded',String(open));
    });
  }
  function syncNavMenu(){
    document.querySelectorAll('#nav [data-nav-key]').forEach(button=>button.classList.toggle('active',button.dataset.navKey===navSelection));
    document.querySelectorAll('#nav .nav-group').forEach(group=>group.classList.toggle('current',group.dataset.group===navKeyGroups[navSelection]));
    syncNavIndicator();
    requestAnimationFrame(()=>syncNavIndicator());
  }
  function syncNavIndicator(immediate=false){
    const nav=$('#nav'),active=nav.querySelector('.nav-link.active');
    if(!active||!active.offsetHeight)return;
    if(immediate)nav.classList.remove('nav-motion-ready');
    const [surface,accent]=['#43583d','#ded1a5'];
    nav.style.setProperty('--nav-rail-x',active.classList.contains('nav-sub-link')?'14px':'0px');
    nav.style.setProperty('--nav-rail-y',`${active.offsetTop}px`);
    nav.style.setProperty('--nav-rail-height',`${active.offsetHeight}px`);
    nav.style.setProperty('--nav-rail-color',surface);
    nav.style.setProperty('--nav-rail-accent',accent);
    if(immediate)requestAnimationFrame(()=>nav.classList.add('nav-motion-ready'));
  }
  function setupNavMotion(){
    const nav=$('#nav'),rail=createCell('span',null,'nav-active-rail');
    rail.setAttribute('aria-hidden','true');nav.prepend(rail);nav.classList.add('nav-has-rail');
    window.addEventListener('resize',()=>{if(!$('#app').classList.contains('hidden'))syncNavIndicator(true);},{passive:true});
  }
  function navClickRipple(button,event){
    if(reducedMotion())return;
    const rect=button.getBoundingClientRect(),ripple=createCell('span',null,'nav-ripple');
    const keyboard=event.detail===0;
    ripple.style.left=`${keyboard?rect.width/2:event.clientX-rect.left}px`;
    ripple.style.top=`${keyboard?rect.height/2:event.clientY-rect.top}px`;
    ripple.setAttribute('aria-hidden','true');button.append(ripple);
    ripple.addEventListener('animationend',()=>ripple.remove(),{once:true});
  }
  function revealPageDetails(next){
    if(reducedMotion())return;
    document.querySelectorAll('.page-reveal').forEach(el=>el.classList.remove('page-reveal'));
    const groups={
      reports:'#reportPanel .report-kpis article, #reportPanel .report-card',
      overview:'.kpis .kpi, .insights .panel, .records',
      entries:'#entriesPanel .feature-stats article, .records',
      shopping:'#shoppingPanel .shopping-stats article, #shoppingPanel .shopping-list-rail, #shoppingPanel .shopping-editor',
      installments:'#installmentsPanel .feature-stats article, #installmentsPanel .plan-card',
      recurring:'#recurringPanel .feature-stats article, #recurringPanel .bill-card',
      personal:'#personalPanel .personal-card, .records'
    };
    [...document.querySelectorAll(groups[next]||'')].slice(0,9).forEach((el,i)=>{
      el.style.setProperty('--reveal-delay',`${70+i*55}ms`);
      el.classList.add('page-reveal');
      const onEnd=event=>{
        if(event.animationName==='pageCardReveal'){
          el.classList.remove('page-reveal');el.style.removeProperty('--reveal-delay');
          el.removeEventListener('animationend',onEnd);
        }
      };
      el.addEventListener('animationend',onEnd);
    });
  }
  function navigateTo(next,navKey=null){
    if(!routeLabels[next])return;
    navSelection=navKey||routeNavKeys[next];
    openNavGroup(navKeyGroups[navSelection]||null);
    syncNavMenu();
    $('#sidebar').classList.remove('open');$('#mobileBackdrop').classList.add('hidden');
    const content=$('.main-content'),changed=page!==next;
    clearTimeout(navSwapTimer);clearTimeout(navCleanTimer);clearTimeout(navDetailTimer);navSequence++;
    content.classList.remove('page-leaving','page-pre-enter','page-entering','page-soft-enter');
    $('#routeCurtain').className='route-curtain';
    page=next;render();
    if(changed){
      if(window.scrollY>80)window.scrollTo({top:0,behavior:reducedMotion()?'auto':'smooth'});
      if(!reducedMotion()){
        void content.offsetWidth;content.classList.add('page-soft-enter');
        navCleanTimer=setTimeout(()=>content.classList.remove('page-soft-enter'),180);
      }
    }
    if((next==='shopping'||next==='reports')&&authValid())loadShoppingLists().catch(error=>toast(error.message,true));
  }

  let reportMode='month',reportWeekStart='',reportMonth='',shoppingDataReady=false;
  function reportWindow(){
    const weeks=purchaseWeeksForMonth(month),select=$('#reportWeek');
    if(reportMonth!==month||!weeks.some(w=>w.start===reportWeekStart)){
      const today=nowISO();
      reportWeekStart=(weeks.find(w=>today>=w.start&&today<=w.end)||weeks[0]).start;
      reportMonth=month;
    }
    select.replaceChildren(...weeks.map((w,i)=>new Option((i+1)+'ª semana · '+dateLabel(w.start)+' a '+dateLabel(w.end),w.start)));
    select.value=reportWeekStart;
    $('#reportWeekField').classList.toggle('hidden',reportMode!=='week');
    if(reportMode==='week'){
      const w=weeks.find(w=>w.start===reportWeekStart);
      const a=new Date(w.start+'T12:00:00'),b=new Date(w.end+'T12:00:00');a.setDate(a.getDate()-7);b.setDate(b.getDate()-7);
      return {start:w.start,end:w.end,prevStart:isoLocalDate(a),prevEnd:isoLocalDate(b)};
    }
    const prev=monthShift(month,-1),last=p=>{const [y,m]=p.split('-').map(Number);return isoLocalDate(new Date(y,m,0,12));};
    return {start:month+'-01',end:last(month),prevStart:prev+'-01',prevEnd:last(prev)};
  }
  function reportEmptyRow(body,cols,message){const tr=createCell('tr'),td=createCell('td',message,'report-empty');td.colSpan=cols;tr.append(td);body.append(tr);}

  function supplyQty(qty,unit){
    if(!unit)return qty?displayQty(qty)+' (sem medida)':'—';
    if(unit==='un')return displayQty(qty)+(qty===1?' unidade':' unidades');
    if(unit==='pct')return displayQty(qty)+(qty===1?' pacote':' pacotes');
    if(unit==='cx')return displayQty(qty)+(qty===1?' caixinha':' caixinhas');
    if(unit==='cartela')return displayQty(qty)+(qty===1?' cartela':' cartelas');
    if(unit==='lata')return displayQty(qty)+(qty===1?' lata':' latas');
    if(unit==='dz')return displayQty(qty)+(qty===1?' dúzia':' dúzias');
    if(unit==='meiaDz')return qty===1?'meia dúzia':displayQty(qty)+' meias dúzias';
    return displayQty(qty)+' '+unit;
  }
  // Grupos visuais do abastecimento; não interferem na categoria financeira.
  const SUPPLY_GROUPS=[
    {name:'Alimentos básicos',icon:'🌾',match:/^(arroz|feijao|acucar|trigo|farinha|flocao|macarrao|massa para lasanha|oleo|sal|milho verde|molho de tomate|vinagre|batata palha|miojo|cup noodles)(?:$| )/},
    {name:'Carnes e proteínas',icon:'🥩',match:/^(carne|file de peito|peito de frango|coxa de frango|coxinha da asa|frango|hamburguer|linguica|lombo|calabresa|presunto|pacu|peixe)(?:$| )/},
    {name:'Leites e derivados',icon:'🥛',match:/^(leite|creme de leite|requeijao|queijo|manteiga|margarina|mistura lactea)(?:$| )/},
    {name:'Ovos',icon:'🥚',match:/^(ovos?|cartela de ovo|duzia de ovo|meia duzia de ovo)(?:$| )/},
    {name:'Hortifruti e temperos',icon:'🥬',match:/^(cebola|alho|pimentao|limao|batata|tomate|cenoura|oregano|louro|frutas?|verduras?)(?:$| )/},
    {name:'Bebidas e lanches',icon:'☕',match:/^(cafe|achocolatado|tang|halls|biscoito|bolacha|wafer|passatempo|chocolate|moeda de chocolate|tortinha|trufa|suco|agua|refrigerante)(?:$| )/},
    {name:'Higiene pessoal',icon:'🧴',match:/^(sabonete|shampoo|desodorante|fio dental|algodao|agua oxigenada|po descolorante|papel higienico|creme dental)(?:$| )/},
    {name:'Limpeza e utilidades',icon:'🧹',match:/^(lava roupa[s]?|detergente|esponja|limp coala|lustra moveis|desengordurante|alcool|papel toalha|coador de cafe|copo descartavel|bicarbonato de sodio|agua sanitaria|vassoura)(?:$| )/}
  ];
  function supplyVisualGroup(p){
    const name=productNameKey(p.name).replace(/-/g,' ');
    if(p.category!=='Mercado e cozinha'){
      return {name:p.category,icon:'•'};
    }
    // Produtos com prefixo "água" não são necessariamente bebidas.
    if(/^agua (oxigenada|sanitaria)(?:$| )/.test(name)){
      return SUPPLY_GROUPS[/^agua oxigenada/.test(name)?6:7];
    }
    return SUPPLY_GROUPS.find(g=>g.match.test(name))||{name:'Outros produtos',icon:'•'};
  }
  // A exportação é independente dos filtros da tela: sempre o mês inteiro
  // e somente a categoria financeira Mercado e cozinha.
  function marketExportData(){
    if(!shoppingDataReady){toast('Aguarde o carregamento das compras antes de exportar.',true);return null;}
    const products=supplyMonthlySnapshot(entries,shoppingLists,month).products.filter(p=>p.category==='Mercado e cozinha');
    if(!products.length){toast('Não há produtos de mercado detalhados neste mês.',true);return null;}
    const map=new Map();
    for(const p of products){
      const group=supplyVisualGroup(p);
      if(!map.has(group.name))map.set(group.name,[]);
      map.get(group.name).push(p);
    }
    const rank=name=>{const i=SUPPLY_GROUPS.findIndex(g=>g.name===name);return i<0?SUPPLY_GROUPS.length:i;};
    const groups=[...map.entries()].sort((a,b)=>rank(a[0])-rank(b[0])||a[0].localeCompare(b[0],'pt-BR'));
    return {month,label:monthLabel(month),products,groups};
  }
  function marketExportNote(p){
    return p.quantityCorrection?'Quantidade ajustada conforme informação da família; registros somam '+supplyQty(p.quantityCorrection.from,p.quantityCorrection.unit)+'.':'';
  }
  function downloadMarketCsv(){
    const data=marketExportData();if(!data)return;
    const safe=value=>{
      let v=String(value??'');
      if(/^[\s]*[=+\-@\t\r]/.test(v))v="'"+v;
      return '"'+v.replace(/"/g,'""')+'"';
    };
    const rows=[['Mês','Grupo','Produto','Quantidade ou valor','Datas de compra','Observação']];
    for(const [group,products] of data.groups){
      for(const p of products){
        const dates=[...new Set(p.purchases.map(x=>x.date))].sort().map(dateLabel).join(' | ');
        rows.push([data.label,group,p.name,supplyMonthlyText(p),dates,marketExportNote(p)]);
      }
    }
    const blob=new Blob(['\uFEFF'+rows.map(row=>row.map(safe).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='compras-mercado-'+data.month+'.csv';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function printMarketOnly(){
    const data=marketExportData();if(!data)return;
    document.querySelector('#marketPrintSheet')?.remove();
    const sheet=createCell('section',null,'market-print-sheet');sheet.id='marketPrintSheet';
    const header=createCell('header',null,'market-print-header');
    header.append(createCell('small','MINHAS FINANÇAS • ABASTECIMENTO'),createCell('h1','Relatório de compras de mercado'),createCell('p',data.label+' · '+data.products.length+' produtos distintos · Mercado e cozinha'));
    sheet.append(header);
    const grid=createCell('div',null,'market-print-grid');
    for(const [group,products] of data.groups){
      const panel=createCell('section',null,'market-print-group');
      panel.append(createCell('h2',group));
      const table=createCell('table'),tbody=createCell('tbody');
      for(const p of products){
        const tr=createCell('tr'),name=createCell('td',p.name),qty=createCell('td',supplyMonthlyText(p));
        const note=marketExportNote(p);
        if(note)name.append(createCell('small',note));
        tr.append(name,qty);tbody.append(tr);
      }
      table.append(tbody);panel.append(table);grid.append(panel);
    }
    sheet.append(grid,createCell('p','Quantidades correspondem às compras registradas no mês, não ao estoque ou consumo. Produtos sem medida identificável ou configurados por valor são exibidos em R$.','market-print-foot'));
    document.body.append(sheet);document.body.classList.add('market-only-print');
    const cleanup=()=>{document.body.classList.remove('market-only-print');sheet.remove();};
    window.addEventListener('afterprint',cleanup,{once:true});
    try{window.print();}catch(error){cleanup();toast('Não foi possível abrir a impressão.',true);}
  }
  function renderMonthlySupply(){
    const snapshot=supplyMonthlySnapshot(entries,shoppingLists,month);
    const filter=$('#supplyCategory'),selected=filter.value||'Mercado e cozinha';
    const categories=[...new Set([...PURCHASE_TYPES,...snapshot.products.map(p=>p.category)])];
    filter.replaceChildren(new Option('Todas as categorias','all'),...categories.map(c=>new Option(c,c)));
    filter.value=selected==='all'||categories.includes(selected)?selected:'Mercado e cozinha';
    const query=productNameKey($('#supplySearch').value),body=$('#supplyMonthRows');
    const items=snapshot.products.filter(p=>(filter.value==='all'||p.category===filter.value)&&reportProductMatches(p,query));
    $('#supplyMonthLabel').textContent=monthLabel(month)+' · '+items.length+' item(ns) na lista';
    body.replaceChildren();
    if(!items.length){body.append(createCell('p',shoppingDataReady?'Nenhum item detalhado neste mês.':'Carregando os detalhes de compras ou dados indisponíveis.','report-note'));return;}
    const grouped=new Map();
    for(const p of items){
      const group=supplyVisualGroup(p);
      if(!grouped.has(group.name))grouped.set(group.name,{...group,items:[]});
      grouped.get(group.name).items.push(p);
    }
    const ordered=[...grouped.values()].sort((a,b)=>{
      const rank=g=>{const i=SUPPLY_GROUPS.findIndex(x=>x.name===g.name);return i<0?SUPPLY_GROUPS.length:i;};
      return rank(a)-rank(b)||a.name.localeCompare(b.name,'pt-BR');
    });
    for(const group of ordered){
      const panel=createCell('section',null,'supply-group-panel'),head=createCell('div',null,'supply-group-head'),symbol=createCell('span',group.icon,'supply-group-icon');
      symbol.setAttribute('aria-hidden','true');
      head.append(symbol,createCell('h4',group.name),createCell('small',group.items.length+' '+(group.items.length===1?'item':'itens')));
      const list=createCell('div',null,'supply-group-list');
      for(const p of group.items){
        const detail=createCell('details',null,'supply-originals supply-group-item'),summary=createCell('summary'),source=createCell('div',null,'supply-original-names');
        summary.append(createCell('span',p.name,'supply-product-name'),createCell('strong',supplyMonthlyText(p),'supply-current-qty'));
      source.append(createCell('small','Histórico de compras ('+p.count+' lançamento(s))'));
      for(const purchase of [...p.purchases].sort((a,b)=>b.date.localeCompare(a.date)||a.original.localeCompare(b.original,'pt-BR'))){
        source.append(createCell('span',dateLabel(purchase.date)+' — '+purchase.original));
      }
      if(p.quantityCorrection)source.append(createCell('small','Quantidade ajustada conforme informação da família: '+supplyQty(p.quantityCorrection.to,p.quantityCorrection.unit)+' (registros somam '+supplyQty(p.quantityCorrection.from,p.quantityCorrection.unit)+'). Valores e histórico preservados.'));
      if(p.parts.some(part=>!part.unit))source.append(createCell('small','Compras exibidas por valor: '+money(p.parts.filter(part=>!part.unit).reduce((sum,part)=>sum+part.cents,0))+' · valor efetivamente registrado.'));
      if(p.assumedRiceCount)source.append(createCell('small',displayQty(p.assumedRiceQty)+' kg de '+p.assumedRiceCount+' registro(s) antigo(s) sem medida, pelo padrão de 1 kg por unidade de arroz.'));
        detail.append(summary,source);list.append(detail);
      }
      panel.append(head,list);body.append(panel);
    }
  }

  function renderReports(){
    renderMonthlySupply();
    const w=reportWindow(),snapshot=reportSnapshot(entries,shoppingLists,w.start,w.end),previous=reportSnapshot(entries,[],w.prevStart,w.prevEnd);
    $('#reportDates').textContent=dateLabel(w.start)+' a '+dateLabel(w.end)+' · Comparação: '+dateLabel(w.prevStart)+' a '+dateLabel(w.prevEnd);
    $('#reportTotal').textContent=money(snapshot.total);$('#reportMarket').textContent=money(snapshot.market);$('#reportOther').textContent=money(snapshot.total-snapshot.market);$('#reportPrevious').textContent=money(previous.total);
    const delta=snapshot.total-previous.total;
    $('#reportChange').textContent=previous.total?((delta>0?'+':'')+(delta/previous.total*100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'% em relação ao anterior'):(delta?money(delta)+' a mais · sem base percentual':'Sem gastos no período anterior');
    const catBox=$('#reportCategories');catBox.replaceChildren();
    if(!snapshot.categories.length)catBox.append(createCell('p','Nenhuma despesa paga no período.','report-note'));
    for(const [cat,value] of snapshot.categories){
      const line=createCell('div',null,'report-category'),header=createCell('div',null,'report-category-head'),track=createCell('div',null,'report-track'),bar=createCell('i');
      header.append(createCell('span',cat),createCell('strong',money(value)));bar.style.width=(snapshot.total?value/snapshot.total*100:0)+'%';track.append(bar);line.append(header,track);catBox.append(line);
    }
    const filter=$('#reportCategory'),selected=filter.value||'all';
    const categories=[...new Set([...PURCHASE_TYPES,...snapshot.categories.map(([name])=>name)])];
    filter.replaceChildren(new Option('Todas as categorias','all'),...categories.map(c=>new Option(c,c)));filter.value=categories.includes(selected)?selected:'all';
    const query=productNameKey($('#reportSearch').value);
    const shown=snapshot.products.filter(p=>(filter.value==='all'||p.category===filter.value)&&reportProductMatches(p,query));
    const tbody=$('#reportProductRows');tbody.replaceChildren();
    if(!shown.length)reportEmptyRow(tbody,5,'Nenhum produto para esta seleção.');
    for(const p of shown){const tr=createCell('tr');tr.append(createCell('td',p.name),createCell('td',p.category),createCell('td',p.unit?supplyQty(p.qty,p.unit):'Não informada'),createCell('td',p.qty&&p.unit?money(p.cents/p.qty)+' / '+p.unit:'—'),createCell('td',money(p.cents)));tbody.append(tr);}
    $('#reportSelection').textContent=shown.length+' itens · '+money(shown.reduce((sum,p)=>sum+p.cents,0));
    const without=$('#reportUnlinkedRows');without.replaceChildren();
    if(!snapshot.unlinked.length)reportEmptyRow(without,4,'Nenhuma despesa sem detalhamento.');
    for(const e of snapshot.unlinked){const tr=createCell('tr');tr.append(createCell('td',e.description),createCell('td',reportCategoryOf(e.category)),createCell('td',dateLabel(e.due)),createCell('td',money(e.cents)));without.append(tr);}
    const unlinkedTotal=snapshot.unlinked.reduce((s,e)=>s+e.cents,0);
    $('#reportCoverage').textContent=(!shoppingDataReady?'Atenção: detalhes de compras ainda não carregados ou indisponíveis. ':'')+'Produtos detalhados: '+money(snapshot.detail)+' · Despesas sem detalhamento: '+money(unlinkedTotal)+(snapshot.mismatch?' · Atenção: '+snapshot.mismatch+' compra(s) com divergência entre os produtos e a despesa vinculada; o total financeiro usa a despesa.':'');
    $('#reportUnitsNote').textContent=snapshot.unknown?snapshot.unknown+ ' item(ns) exibidos por valor pago, conforme a regra do produto ou por falta de medida identificada.':'Nomes equivalentes são consolidados conforme a unidade de exibição de cada produto.';
  }
  function render(){
    $('#monthLabel').textContent=monthLabel(month);$('#summaryMonth').textContent=monthLabel(month);
    const current=entries.filter(e=>e.due.startsWith(month));
    const expense=current.reduce((sum,e)=>sum+e.cents,0);
    const paid=current.filter(e=>e.status==='Pago').reduce((sum,e)=>sum+e.cents,0);
    const pending=current.filter(e=>e.status!=='Pago').reduce((sum,e)=>sum+e.cents,0);
    const percent=expense?Math.min(100,Math.max(0,paid/expense*100)):0;
    $('#expenseTotal').textContent=money(expense);$('#paidTotal').textContent=money(paid);$('#pendingTotal').textContent=money(pending);
    $('#paidPercent').textContent=percent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';$('#paidBar').style.width=percent+'%';$('#paymentProgress').setAttribute('aria-valuenow',String(Math.round(percent)));
    const groups=new Map();for(const e of current.filter(e=>e.type==='Saída'))groups.set(e.category,(groups.get(e.category)||0)+e.cents);const sorted=[...groups.entries()].sort((a,b)=>b[1]-a[1]);$('#categoryCount').textContent=`${groups.size} categorias`;$('#chartTotal').textContent=money(expense);
    if(expense){let start=0;const stops=[];for(let i=0;i<sorted.length;i++){const size=sorted[i][1]/expense*100;stops.push(`${COLORS[i%COLORS.length]} ${start.toFixed(4)}% ${(start+size).toFixed(4)}%`);start+=size;}$('#donut').style.background=`conic-gradient(${stops.join(',')})`;}else $('#donut').style.background='var(--border)';
    const legend=$('#categoryLegend');legend.replaceChildren();if(!sorted.length)legend.append(createCell('p','Adicione suas primeiras despesas para visualizar o gráfico.','empty-legend'));else sorted.slice(0,7).forEach(([cat,val],i)=>{const share=val/expense*100;const percentage=share<1?`${share.toLocaleString('pt-BR',{maximumFractionDigits:1})}%`:`${Math.round(share)}%`;const div=createCell('div',null,'legend-item'),dot=createCell('i'),label=createCell('span',cat),percent=createCell('b',percentage);dot.style.background=COLORS[i%COLORS.length];div.append(dot,label,percent);legend.append(div);});
    const titles={reports:"Relatório de despesas",overview:'Últimas despesas',entries:'Despesas do mês',shopping:'Compras registradas',installments:'Parcelas do mês',recurring:'Contas fixas do mês',personal:'Gastos pessoais do mês'};
    const crumbs={reports:"Relatórios",overview:'Visão geral',entries:'Contas',shopping:'Registrar compras',installments:'Parcelamentos',recurring:'Contas fixas',personal:'Gastos pessoais'};
    const subtitles={reports:"Gastos e abastecimento",overview:'Uma prévia das despesas mais recentes',entries:'Pesquise e gerencie suas despesas',shopping:'Produtos e valores de compras já realizadas',installments:'Controle de parcelas',recurring:'Vencimentos das contas fixas',personal:'Seus cuidados individuais'};
    const headings={reports:"Relatórios da casa",overview:'Visão geral',entries:'Contas e despesas',shopping:'Registro de compras',installments:'Parcelamentos',recurring:'Contas fixas',personal:'Gastos pessoais'};
    const descriptions={reports:"Veja quanto gastaram e quais produtos compraram em cada semana ou mês.",overview:'Acompanhe os gastos da casa, os pagamentos e as despesas pendentes.',entries:'Todas as despesas da casa em um só lugar.',shopping:'Informe os produtos adquiridos e registre o total pago em uma única despesa.',installments:'Veja o progresso de cada compra e as próximas parcelas.',recurring:'Acompanhe o que vence e confirme os pagamentos do mês.',personal:'Autocuidado e despesas individuais, com tudo organizado por pessoa.'};
    if(page==='shopping'&&shoppingView==='new'){headings.shopping='Nova compra';descriptions.shopping='Registre os produtos adquiridos, com quantidades e preços pagos.';crumbs.shopping='Nova compra';}
    if(page==='shopping'&&shoppingView==='history'){headings.shopping='Histórico de compras';descriptions.shopping='Consulte compras anteriores e os produtos de cada registro.';crumbs.shopping='Histórico de compras';}
    $('#recordsTitle').textContent=titles[page];$('#crumb').textContent=crumbs[page];
    $('#recordsSubtitle').textContent=subtitles[page];
    $('#pageTitle').textContent=headings[page];
    $('#pageSubtitle').textContent=descriptions[page];
    document.querySelector('.headline .overline').textContent={reports:'ANÁLISE DE GASTOS',overview:'SEU PAINEL FINANCEIRO',entries:'HISTÓRICO DE DESPESAS',shopping:'CADASTRO DE COMPRAS REALIZADAS',installments:'PLANEJAMENTO DE COMPRAS',recurring:'ORGANIZAÇÃO DA CASA',personal:'ESPAÇO INDIVIDUAL'}[page];
    $('#newEntry').textContent='＋ Nova despesa';
    $('#emptyAdd').textContent='＋ Adicionar despesa';
    $('#emptyRecordsTitle').textContent='Nenhuma despesa neste mês';
    $('#emptyRecordsDetail').textContent='Comece adicionando uma despesa.';
    $('#personalPanel').classList.toggle('hidden',page!=='personal');
    $('#shoppingPanel').classList.toggle('hidden',page!=='shopping');
    $('#shoppingPanel').classList.toggle('shopping-new-view',shoppingView==='new');
    $('#shoppingPanel').classList.toggle('shopping-history-view',shoppingView==='history');
    $('#shoppingPanel').classList.toggle('shopping-history-show-detail',shoppingView==='history'&&Boolean(shoppingDraft?.row));
    $('.period-bar').classList.toggle('hidden',page==='shopping');
    $('#newEntry').classList.toggle('hidden',page==='shopping'||page==='reports');
    document.querySelector('.kpis').classList.toggle('hidden',page!=='overview');
    document.querySelector('.insights').classList.toggle('hidden',page!=='overview');
    $('.records').classList.toggle('hidden',page==='installments'||page==='recurring'||page==='shopping'||page==='reports');
    $('#entriesPanel').classList.toggle('hidden',page!=='entries');
    $('#installmentsPanel').classList.toggle('hidden',page!=='installments');
    $('#recurringPanel').classList.toggle('hidden',page!=='recurring');
    $('#entriesPaid').textContent=money(paid);$('#entriesExpense').textContent=money(expense);$('#entriesCount').textContent=String(current.length);
    $('#reportPanel').classList.toggle('hidden',page!=='reports');
    if(page==='reports')renderReports();
    if(page==='installments')renderInstallments();
    if(page==='recurring')renderRecurring();
    if(page==='shopping'){renderFoodBudget();renderShopping();}
    const personal=current.filter(e=>e.type==='Saída'&&e.scope==='Pessoal');
    $('#personalCrispimTotal').textContent=money(personal.filter(e=>e.person==='Crispim').reduce((sum,e)=>sum+e.cents,0));
    $('#personalYashaTotal').textContent=money(personal.filter(e=>e.person==='Yasha').reduce((sum,e)=>sum+e.cents,0));
    let displayed=current.filter(e=>page==='personal'?e.scope==='Pessoal':true);
    if(page==='personal'&&$('#personalPersonFilter').value!=='todos')displayed=displayed.filter(e=>e.person===$('#personalPersonFilter').value);
    displayed.sort((a,b)=>b.due.localeCompare(a.due)||b.created.localeCompare(a.created));
    const query=page==='overview'?'':$('#search').value.trim().toLocaleLowerCase('pt-BR');if(query)displayed=displayed.filter(e=>`${e.description} ${e.category} ${e.payer} ${e.payment} ${e.person}`.toLocaleLowerCase('pt-BR').includes(query));
    const totalDisplayed=displayed.length;
    if(page==='overview')displayed=displayed.slice(0,6);
    $('#recordCount').textContent=page==='overview'?`${displayed.length} de ${totalDisplayed} registros`:`${displayed.length} registros`;
    $('#search').classList.toggle('hidden',page==='overview');
    $('#viewAllEntries').classList.toggle('hidden',page!=='overview');
    const tbody=$('#recordBody');tbody.replaceChildren();$('#emptyRecords').classList.toggle('hidden',displayed.length>0);
    for(const e of displayed){
      const tr=createCell('tr'),nameTd=createCell('td'),box=createCell('div',null,'record-name'),symbol=createCell('b',e.scope==='Pessoal'?'♡':'↗'),text=createCell('div'),strong=createCell('strong',e.description);
      const detailParts=[e.installments?`Parcela ${e.installment} de ${e.installments}`:e.recurring?'Conta mensal':e.scope==='Pessoal'?`Pessoal · ${e.person}`:e.type];
      if(e.quantity)detailParts.push(`Qtd.: ${e.quantity}`);
      const detail=createCell('small',detailParts.join(' · '));text.append(strong,detail);box.append(symbol,text);nameTd.append(box);
      const catTd=createCell('td'),tag=createCell('span',e.category,'category-tag');catTd.append(tag);
      const payerTd=createCell('td',e.payer,'table-secondary');
      const paymentTd=createCell('td',e.payment,'table-secondary');
      const dateTd=createCell('td',/\d{4}-\d{2}-\d{2}/.test(e.due)?new Date(`${e.due}T12:00:00`).toLocaleDateString('pt-BR'):e.due);
      const amountTd=createCell('td',`− ${money(e.cents)}`,'amount-expense');
      const statusTd=createCell('td'),status=createCell('button',e.status,e.status==='Pendente'?'state pending':'state done');status.title='Clique para mudar a situação';status.addEventListener('click',()=>setStatus(e.id));statusTd.append(status);
      const actions=createCell('td'),edit=createCell('button','✎','icon-button'),remove=createCell('button','♲','icon-button');edit.title='Editar';remove.title='Excluir';edit.addEventListener('click',()=>openModal(e.type,e.id));remove.addEventListener('click',()=>deleteRecord(e.id));actions.append(edit,remove);
      tr.append(nameTd,catTd,payerTd,paymentTd,dateTd,amountTd,statusTd,actions);tbody.append(tr);
    }
  }

  function setupHeaderLayout(){
    const horizontal=window.matchMedia('(min-width: 901px)'),nav=$('#nav');
    function closeDesktopMenu(){if(horizontal.matches){openNavGroup(null);syncNavMenu();}}
    nav.addEventListener('click',event=>{if(event.target.closest('.nav-sub-link'))closeDesktopMenu();});
    document.addEventListener('click',event=>{if(horizontal.matches&&!nav.contains(event.target))closeDesktopMenu();});
    document.addEventListener('keydown',event=>{if(event.key==='Escape')closeDesktopMenu();});
  }

  function attach(){$('#loginButton').addEventListener('click',()=>login());$('#switchAccountButton').addEventListener('click',()=>login(true));$('#logout').addEventListener('click',logout);$('#newEntry').addEventListener('click',()=>openModal());$('#emptyAdd').addEventListener('click',()=>openModal());$('#newExpense').addEventListener('click',()=>openModal('Saída'));
    $('#addInstallment').addEventListener('click',newInstallment);$('#addRecurring').addEventListener('click',newRecurring);
    $('#viewAllEntries').addEventListener('click',()=>{navigateTo('entries','accounts');});
    $('#prevMonth').addEventListener('click',()=>{month=monthShift(month,-1);render();});$('#nextMonth').addEventListener('click',()=>{month=monthShift(month,1);render();});$('#currentMonth').addEventListener('click',()=>{month=currentMonth();render();});$('#refresh').addEventListener('click',async()=>{try{await loadRows(true);if(page==='shopping'||page==='reports')await loadShoppingLists();}catch(e){toast(e.message,true)}});
    $('#search').addEventListener('input',render);
    $('#nav').addEventListener('click',event=>{
      const b=event.target.closest('button[data-page]');if(!b)return;

      const key=b.dataset.navKey,next=b.dataset.page,group=b.dataset.groupToggle;
      if(group&&navSelection===key&&b.closest('.nav-group').classList.contains('open')){
        openNavGroup(null);syncNavMenu();return;
      }
      if(key==='shopping-new'){
        if(!shoppingOpenNew())return;
        if(page!=='shopping')navigateTo('shopping','shopping-new');
        return;
      }
      if(key==='shopping-history')shoppingView='history';
      if(key==='shopping')shoppingView='overview';
      navigateTo(next,key);
    });
    $('.side-brand').addEventListener('click',event=>{event.preventDefault();navigateTo('overview');});
    $('#reportMode').addEventListener('change',()=>{reportMode=$('#reportMode').value;renderReports();});
    $('#reportWeek').addEventListener('change',()=>{reportWeekStart=$('#reportWeek').value;renderReports();});
    $('#reportCategory').addEventListener('change',renderReports);$('#reportSearch').addEventListener('input',renderReports);
    $('#supplyCategory').addEventListener('change',renderMonthlySupply);
    $('#supplySearch').addEventListener('input',renderMonthlySupply);
    $('#reportPrint').addEventListener('click',()=>window.print());
    $('#marketPrint').addEventListener('click',printMarketOnly);
    $('#marketCsv').addEventListener('click',downloadMarketCsv);
    $('#menuToggle').addEventListener('click',()=>{$('#sidebar').classList.add('open');$('#mobileBackdrop').classList.remove('hidden');});$('#mobileBackdrop').addEventListener('click',()=>{$('#sidebar').classList.remove('open');$('#mobileBackdrop').classList.add('hidden');});
    $('#closeModal').addEventListener('click',closeModal);$('#cancelModal').addEventListener('click',closeModal);$('#modalBackdrop').addEventListener('click',event=>{if(event.target===$('#modalBackdrop'))closeModal();});document.addEventListener('keydown',event=>{if(event.key==='Escape')closeModal();});
    $('#entryForm').addEventListener('submit',saveForm);$('#scope').addEventListener('change',updateScope);$('#installments').addEventListener('change',updateFormHints);$('#recurring').addEventListener('change',()=>{if($('#recurring').checked)$('#installments').value=1;updateFormHints();});
    $('#personalPersonFilter').addEventListener('change',render);
    $('#shoppingNew').addEventListener('click',shoppingNewList);$('#shoppingEmptyCreate').addEventListener('click',shoppingNewList);
    $('#shoppingDuplicate').addEventListener('click',shoppingDuplicate);
    $('#shoppingEdit').addEventListener('click',shoppingStartEdit);
    $('#shoppingCancelEdit').addEventListener('click',shoppingCancelEdit);
    $('#shoppingAddItem').addEventListener('click',()=>{if(!shoppingDraft||shoppingSaving||(shoppingDraft.status==='Finalizada'&&!shoppingEditingFinalized))return;if(shoppingDraft.items.length>=100){toast('Máximo de 100 itens por lista.',true);return;}shoppingDraft.items.push(blankShoppingItem());shoppingRenderItems();shoppingChanged();const inputs=$('#shoppingItems').querySelectorAll('input[aria-label="Nome do produto"]');inputs[inputs.length-1]?.focus();});
    document.addEventListener('keydown',shoppingNumpadEnter);
    // Compras finalizadas também são editáveis quando o usuário ativa Editar compra.
    // O evento change da data e dos seletores deve marcar o rascunho como alterado.
    function updateShoppingField(id){
      if(!shoppingDraft||shoppingSaving||(shoppingDraft.status==='Finalizada'&&!shoppingEditingFinalized))return;
      const key=id==='shoppingTitle'?'title':id==='shoppingDate'?'date':id==='shoppingPayer'?'payer':id==='shoppingPayment'?'payment':id==='shoppingCategory'?'category':'purchasedDate';
      const value=document.getElementById(id).value;
      if(shoppingDraft[key]===value)return;
      shoppingDraft[key]=value;
      shoppingChanged();
    }
    for(const id of ['shoppingTitle','shoppingDate','shoppingCategory','shoppingPayer','shoppingPayment','shoppingPurchaseDate'])
      document.getElementById(id).addEventListener('change',()=>updateShoppingField(id));
    $('#shoppingTitle').addEventListener('input',()=>updateShoppingField('shoppingTitle'));
    $('#shoppingSave').addEventListener('click',()=>shoppingEditingFinalized?shoppingSaveCompleted():shoppingSave().catch(()=>{}));
    $('#shoppingFinish').addEventListener('click',shoppingFinish);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&authValid()&&profile){loadRows().catch(()=>{});if((page==='shopping'||page==='reports')&&!shoppingDirty)loadShoppingLists().catch(()=>{});}});
  }
  $('#payer').add(new Option('Ambos','Ambos'));
  $('#payment').prepend(new Option('Selecione...',''));$('#payment').required=true;
  const viewAllButton=createCell('button','Ver todos →','view-all-button');viewAllButton.id='viewAllEntries';viewAllButton.type='button';$('.record-tools').append(viewAllButton);
  prepareBRLField($('#amount'));setupNavMotion();attach();setupHeaderLayout();updateLoginOptions();updateScope();updateFormHints();$('#dueDate').value=nowISO();render();
  if(!CONFIG.GOOGLE_CLIENT_ID||CONFIG.GOOGLE_CLIENT_ID.startsWith('CONFIGURAR_')){$('#loginHint').textContent='Aguardando configuração do login Google para ativar o site.';$('#loginButton').disabled=true;}
})();

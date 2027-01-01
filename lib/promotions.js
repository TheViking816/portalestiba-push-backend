const product='prod_TeoVhr5WSF77F3'
const campaign='bienvenida2027'
const plans={
 annual:{price:'price_1Shc9sFaw8romGYaAdQia54L',amount:4999},
 monthly:{price:'price_1ShUsJFaw8romGYaKSImR29Z',amount:499}
}
const initial={enabled:true,headline:'Empieza 2027 con Premium',start:'2027-01-01',end:'2027-01-31',annual:true,monthly:true,annualDiscount:15,monthlyDiscount:2.5}
const day=(now=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid'}).format(now)
function offer(c,eligible,now){
 const active=!!(eligible&&c.enabled&&day(now)>=c.start&&day(now)<=c.end)
 const result={headline:c.headline,end:c.end,active}
 for(const [id,p] of Object.entries(plans))result[id]=p.amount-(active&&c[id]?Math.round(c[id+'Discount']*100):0)
 return result
}

const {randomBytes}=require('node:crypto')
const campaignKey=id=>id===campaign || /^pev_[0-9a-f]{16}$/.test(id)
function invalid(message){
 const error=new Error(message)
 error.promotionError=true
 throw error
}
function parse(metadata){
 if(!metadata[campaign])throw Error('Missing campaign')
 return Object.entries(metadata).filter(([id])=>campaignKey(id)).map(([id,value])=>{
  const c=JSON.parse(value)
  return {...c,id,name:c.name||'Bienvenida 2027',revision:c.revision||0}
 }).sort((a,b)=>a.start?.localeCompare(b.start)||a.id.localeCompare(b.id))
}
async function list(s){
 return parse((await s.products.retrieve(product)).metadata)
}
async function config(s,now){
 const campaigns=await list(s)
 const today=day(now)
 return campaigns.find(c=>c.enabled&&c.start<=today&&today<=c.end)||{...initial,enabled:false}
}
async function save(s,input){
 if(!input||typeof input!=='object')invalid('Faltan datos de la campaña.')
 const metadata=(await s.products.retrieve(product)).metadata
 const campaigns=parse(metadata)
 const creating=input.id===null
 const current=campaigns.find(x=>x.id===input.id)
 if(!creating&&(!current||current.revision!==input.revision))invalid('La campaña cambió. Vuelve a abrir Admin antes de guardar.')
 if(creating&&Object.keys(metadata).length>=50)invalid('No hay espacio disponible para otra campaña en Stripe.')
 const id=creating?'pev_'+randomBytes(8).toString('hex'):current.id
 const c=Object.fromEntries(Object.keys(initial).map(k=>[k,input[k]]))
 c.name=typeof input.name==='string'?input.name.trim():''
 c.revision=(current?.revision||0)+1
 if(!c.name||c.name.length>45||campaigns.some(x=>x.id!==id&&x.name.toLowerCase()===c.name.toLowerCase()))invalid('Escribe un nombre de campaña único de hasta 45 caracteres.')
 const validDate=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)
 if(!validDate(c.start)||!validDate(c.end)||c.end<c.start||typeof c.headline!=='string'||!c.headline.trim()||c.headline.length>75||
 [c.enabled,c.annual,c.monthly].some(x=>typeof x!=='boolean')||c.enabled&&!c.annual&&!c.monthly)invalid('Revisa el mensaje, las fechas y los planes seleccionados.')
 const conflict=campaigns.find(x=>x.id!==id&&x.enabled&&c.start<=x.end&&x.start<=c.end)
 if(c.enabled&&conflict)invalid('Las fechas coinciden con «'+conflict.name+'». Elige otras fechas o guarda sin activar.')
 for(const [plan,p] of Object.entries(plans)){
  const amount=Math.round(c[plan+'Discount']*100)
  if(!Number.isInteger(amount)||amount<1||amount>p.amount-50)invalid('El descuento debe dejar al menos 0,50 € por pagar.')
  c[plan+'Discount']=amount/100
  c[plan+'Coupon']=(id===campaign?'ESTIBA27':id)+'_'+plan+'_'+amount
 }
 const value=JSON.stringify(c)
 if(value.length>500)invalid('Acorta el nombre o el mensaje de la campaña.')
 for(const plan of Object.keys(plans)){
  if(!c.enabled||!c[plan])continue
  const amount=Math.round(c[plan+'Discount']*100)
  const key=c[plan+'Coupon']
  let coupon=await s.coupons.retrieve(key).catch(e=>{if(e.code!=='resource_missing')throw e})
  if(!coupon)coupon=await s.coupons.create({id:key,name:c.name+' · '+(plan==='annual'?'Anual':'Mensual'),currency:'eur',amount_off:amount,duration:'once',applies_to:{products:[product]}})
  if(!coupon.valid||coupon.currency!=='eur'||coupon.amount_off!==amount||coupon.duration!=='once')throw Error('Invalid coupon')
 }
 // Only patch the selected key. In particular, never rewrite the legacy record on creation.
 await s.products.update(product,{metadata:{[id]:value}})
 return {...c,id}
}
async function report(s,cursor){
 const page=await s.checkout.sessions.list({limit:100,status:'complete',created:{gte:1798758000},...(cursor?{starting_after:cursor}:{})})
 const rows=page.data.filter(x=>campaignKey(x.metadata?.campaign)&&x.payment_status==='paid'&&x.total_details?.amount_discount>0).map(x=>({
  campaign:x.metadata.campaign,chapa:x.metadata.chapa,plan:x.metadata.plan,amount:x.amount_total,discount:x.total_details.amount_discount,created:x.created
 }))
 return {rows,cursor:page.has_more?page.data.at(-1).id:null}
}
async function monitor(s,cursor){
 const [page,catalog]=await Promise.all([report(s,cursor),cursor?null:list(s)])
 if(catalog)page.campaigns=catalog.map(({id,name,start,end,enabled})=>({id,name,start,end,enabled}))
 return page
}
module.exports={campaign,plans,initial,config,save,offer,report,list,monitor}

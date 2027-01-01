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
async function config(s){
 const value=(await s.products.retrieve(product)).metadata[campaign]
 if(!value)throw Error('Missing campaign')
 return JSON.parse(value)
}
async function save(s,input){
 const c=Object.fromEntries(Object.keys(initial).map(k=>[k,input[k]]))
 const validDate=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)
 if(!validDate(c.start)||!validDate(c.end)||c.end<c.start||typeof c.headline!=='string'||!c.headline.trim()||c.headline.length>75||
 [c.enabled,c.annual,c.monthly].some(x=>typeof x!=='boolean')||c.enabled&&!c.annual&&!c.monthly)throw Error('Invalid settings')
 for(const [id,p] of Object.entries(plans)){
  const amount=Math.round(c[id+'Discount']*100)
  if(!Number.isInteger(amount)||amount<1||amount>p.amount-50)throw Error('Invalid amount')
  c[id+'Discount']=amount/100
  const key='ESTIBA27_'+id+'_'+amount
  let coupon=await s.coupons.retrieve(key).catch(e=>{if(e.code!=='resource_missing')throw e})
  if(!coupon)coupon=await s.coupons.create({id:key,name:'Bienvenida 2027 · '+(id==='annual'?'Anual':'Mensual'),currency:'eur',amount_off:amount,duration:'once',applies_to:{products:[product]}})
  if(!coupon.valid||coupon.currency!=='eur'||coupon.amount_off!==amount||coupon.duration!=='once')throw Error('Invalid coupon')
  c[id+'Coupon']=key
 }
 await s.products.update(product,{metadata:{[campaign]:JSON.stringify(c)}})
 return c
}
async function report(s,cursor){
 const page=await s.checkout.sessions.list({limit:100,status:'complete',created:{gte:1798758000},...(cursor?{starting_after:cursor}:{})})
 const rows=page.data.filter(x=>x.metadata?.campaign===campaign&&x.payment_status==='paid'&&x.total_details?.amount_discount>0).map(x=>({
  chapa:x.metadata.chapa,plan:x.metadata.plan,amount:x.amount_total,discount:x.total_details.amount_discount,created:x.created
 }))
 return {rows,cursor:page.has_more?page.data.at(-1).id:null}
}
module.exports={campaign,plans,initial,config,save,offer,report}

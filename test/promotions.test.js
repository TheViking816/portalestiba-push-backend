const test=require('node:test')
const assert=require('node:assert/strict')
const promo=require('../lib/promotions')
const original=JSON.stringify({...promo.initial,annualCoupon:'ESTIBA27_annual_1500',monthlyCoupon:'ESTIBA27_monthly_250'})
function fixture(){
 const metadata={bienvenida2027:original}
 const coupons=new Map()
 const stripe={
  products:{retrieve:async()=>({metadata}),update:async(_,x)=>Object.assign(metadata,x.metadata)},
  coupons:{retrieve:async id=>coupons.get(id),create:async x=>{coupons.set(x.id,x);return {...x,valid:true}}}
 }
 return {stripe,metadata,coupons}
}
const draft={...promo.initial,id:null,name:'Verano',headline:'Oferta de verano',start:'2027-07-01',end:'2027-07-31',enabled:false,monthlyDiscount:1}
test('draft, activation and independent coupons preserve the legacy record',async()=>{
 const {stripe,metadata,coupons}=fixture()
 const c=await promo.save(stripe,draft)
 assert.equal(coupons.size,0)
 const july=new Date('2027-06-30T22:00:00Z')
 assert.equal((await promo.config(stripe,july)).enabled,false)
 const live=await promo.save(stripe,{...c,enabled:true})
 assert.equal(live.id,c.id)
 assert.equal((await promo.config(stripe,july)).id,c.id)
 assert.equal(promo.offer(live,true,july).monthly,399)
 assert.equal(promo.offer(live,false,july).monthly,499)
 assert.equal(coupons.get(live.annualCoupon).duration,'once')
 assert.notEqual(live.annualCoupon,'ESTIBA27_annual_1500')
 assert.equal((await promo.config(stripe,new Date('2027-01-31T22:59Z'))).id,'bienvenida2027')
 await assert.rejects(promo.save(stripe,c),/cambió/)
 assert.equal(metadata.bienvenida2027,original)
})
test('overlap, duplicate name and unknown IDs cannot replace the original',async()=>{
 const {stripe,metadata,coupons}=fixture()
 await assert.rejects(promo.save(stripe,{...draft,enabled:true,start:'2027-01-31'}),/coinciden/)
 await assert.rejects(promo.save(stripe,{...draft,name:'bienvenida 2027'}),/único/)
 await assert.rejects(promo.save(stripe,{...draft,id:'otro'}),/cambió/)
 assert.deepEqual(metadata,{bienvenida2027:original})
 assert.equal(coupons.size,0)
})
test('first payments are tagged by campaign across pages, including legacy payments',async()=>{
 const {stripe}=fixture()
 const c=await promo.save(stripe,draft)
 const sale=campaign=>({id:'cs_1',metadata:{campaign,chapa:'100',plan:'annual'},payment_status:'paid',amount_total:3499,total_details:{amount_discount:1500}})
 stripe.checkout={sessions:{list:async params=>params.starting_after?{data:[sale(c.id)]}:{data:[{...sale(c.id),payment_status:'unpaid'},sale('other'),sale('bienvenida2027')],has_more:true}}}
 const first=await promo.monitor(stripe)
 assert.equal(first.campaigns.length,2)
 assert.deepEqual(first.rows.map(x=>x.campaign),['bienvenida2027'])
 const second=await promo.monitor(stripe,first.cursor)
 assert.deepEqual(second.rows.map(x=>x.campaign),[c.id])
})

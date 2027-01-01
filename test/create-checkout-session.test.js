const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

let premiumResult = { data: null, error: null };
let subscriptionResult = { data: [] };
let subscriptionResultsByCustomer = null;
let openSessionResult = { data: [] };
let checkoutCreateCalls = 0;
let metadataCustomers = [];
let emailCustomers = [];

const fakeStripe = {
  products:{retrieve:async()=>({metadata:{bienvenida2027:JSON.stringify({enabled:false})}})},
  subscriptions: {
    list: async ({ customer }) => subscriptionResultsByCustomer?.[customer] || subscriptionResult
  },
  checkout: {
    sessions: {
      list: async () => openSessionResult,
      create: async params => {
        checkoutCreateCalls += 1;
        return { amount_total:4999,currency:'eur',id: 'cs_test', url: 'https://checkout.stripe.test/session', ...params };
      }
    }
  },
  billingPortal: {
    sessions: {
      create: async () => ({ url: 'https://billing.stripe.test/portal' })
    }
  },
  customers: {
    search: async ({ query }) => ({
      data: query.startsWith('email:') ? emailCustomers : metadataCustomers
    }),
    create: async () => ({ id: 'cus_test' })
  }
};

function createQuery(result) {
  return {
    select() { return this; },
    eq() { return this; },
    limit() { return this; },
    maybeSingle: async () => result
  };
}

const fakeSupabase = {
  rpc:async()=>({data:{chapa:'735'}}),
  from(table) {
    if (table === 'usuarios_premium') return createQuery(premiumResult);
    return createQuery({ data: { email: 'test@example.com', nombre: 'Test' }, error: null });
  }
};

const originalLoad = Module._load;
Module._load = function mockExternalModules(request, parent, isMain) {
  if (request === 'stripe') {
    return () => fakeStripe;
  }
  if (request === '@supabase/supabase-js') {
    return { createClient: () => fakeSupabase };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const checkoutHandler = require('../api/create-checkout-session');
const { normalizeChapa, hasBlockingSubscription, escapeStripeSearchValue } = checkoutHandler._test;
Module._load = originalLoad;

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

function createRequest() {
  return {
    method: 'POST',
    headers: { origin: 'https://portal-estiba-vlc.vercel.app' },
    body: { sessionHash:'a'.repeat(64),amount:4999, priceId: 'price_1Shc9sFaw8romGYaAdQia54L' }
  };
}

test('normaliza chapas validas y rechaza entradas manipuladas', () => {
  assert.equal(normalizeChapa(' 735 '), '735');
  assert.equal(normalizeChapa(735), '735');
  assert.equal(normalizeChapa(''), null);
  assert.equal(normalizeChapa('735x'), null);
});

test('escapa valores usados en busquedas de Stripe', () => {
  assert.equal(escapeStripeSearchValue("o'hara\\test"), "o\\'hara\\\\test");
});

test('bloquea cualquier suscripcion que todavia pueda cobrar o completarse', () => {
  for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused']) {
    assert.equal(hasBlockingSubscription([{ status }]), true, status);
  }
});

test('permite un alta nueva solo cuando todas las suscripciones terminaron', () => {
  assert.equal(hasBlockingSubscription([{ status: 'canceled' }]), false);
  assert.equal(hasBlockingSubscription([{ status: 'incomplete_expired' }]), false);
  assert.equal(hasBlockingSubscription([]), false);
});

test('una suscripcion existente abre el portal y nunca crea otro checkout', async () => {
  premiumResult = {
    data: { estado: 'active', periodo_fin: '2027-04-13T13:16:18Z', stripe_customer_id: 'cus_existing' },
    error: null
  };
  subscriptionResult = { data: [{ id: 'sub_existing', status: 'active' }] };
  openSessionResult = { data: [] };
  subscriptionResultsByCustomer = null;
  metadataCustomers = [];
  emailCustomers = [];
  checkoutCreateCalls = 0;

  const res = createResponse();
  await checkoutHandler(createRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.alreadyActive, true);
  assert.equal(res.body.url, 'https://billing.stripe.test/portal');
  assert.equal(checkoutCreateCalls, 0);
});

test('si Supabase falla, el checkout falla cerrado y no duplica', async () => {
  premiumResult = { data: null, error: { message: 'timeout' } };
  subscriptionResult = { data: [] };
  subscriptionResultsByCustomer = null;
  metadataCustomers = [];
  emailCustomers = [];
  checkoutCreateCalls = 0;

  const res = createResponse();
  await checkoutHandler(createRequest(), res);

  assert.equal(res.statusCode, 503);
  assert.equal(checkoutCreateCalls, 0);
});

test('una suscripcion terminada permite checkout reutilizando el cliente', async () => {
  premiumResult = {
    data: { estado: 'canceled', periodo_fin: '2026-01-01T00:00:00Z', stripe_customer_id: 'cus_existing' },
    error: null
  };
  subscriptionResult = { data: [{ id: 'sub_old', status: 'canceled' }] };
  subscriptionResultsByCustomer = null;
  metadataCustomers = [];
  emailCustomers = [];
  openSessionResult = { data: [] };
  checkoutCreateCalls = 0;

  const res = createResponse();
  await checkoutHandler(createRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, 'https://checkout.stripe.test/session');
  assert.equal(checkoutCreateCalls, 1);
});

test('bloquea una suscripcion activa encontrada en otra ficha con el mismo email', async () => {
  premiumResult = { data: null, error: null };
  subscriptionResult = { data: [] };
  subscriptionResultsByCustomer = {
    cus_duplicate: { data: [{ id: 'sub_duplicate', status: 'active' }] }
  };
  metadataCustomers = [];
  emailCustomers = [{ id: 'cus_duplicate', email: 'test@example.com' }];
  openSessionResult = { data: [] };
  checkoutCreateCalls = 0;

  const res = createResponse();
  await checkoutHandler(createRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.alreadyActive, true);
  assert.equal(res.body.reason, 'subscription_exists');
  assert.equal(checkoutCreateCalls, 0);
});

test('reutiliza una ficha por email cuando sus suscripciones anteriores terminaron', async () => {
  premiumResult = { data: null, error: null };
  subscriptionResult = { data: [] };
  subscriptionResultsByCustomer = {
    cus_reusable: { data: [{ id: 'sub_canceled', status: 'canceled' }] }
  };
  metadataCustomers = [];
  emailCustomers = [{ id: 'cus_reusable', email: 'test@example.com' }];
  openSessionResult = { data: [] };
  checkoutCreateCalls = 0;

  const res = createResponse();
  await checkoutHandler(createRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, 'https://checkout.stripe.test/session');
  assert.equal(checkoutCreateCalls, 1);
});

test('no admite una chapa sin sesión',async()=>{
 const res=createResponse()
 await checkoutHandler({...createRequest(),body:{chapa:'735'}},res)
 assert.equal(res.statusCode,401)
})
test('primer pago, fin de campaña en Madrid y antiguos suscriptores',()=>{
 const {offer,initial}=require('../lib/promotions')
 const at=new Date('2027-01-31T22:59:59Z')
 assert.equal(offer(initial,true,at).annual,3499)
 assert.equal(offer(initial,true,at).monthly,249)
 assert.equal(offer(initial,false,at).annual,4999)
 assert.equal(offer(initial,true,new Date('2027-01-31T23:00:00Z')).monthly,499)
})
test('informe solo con altas pagadas de la campaña',async()=>{
 const row={metadata:{campaign:'bienvenida2027',chapa:'735'},total_details:{amount_discount:250},payment_status:'paid'}
 const result=await require('../lib/promotions').report({checkout:{sessions:{list:async()=>({data:[row,{...row,metadata:{}},{...row,payment_status:'unpaid'}]})}}})
 assert.equal(result.rows.length,1)
})

test('checkout assigns both session and subscription to the selected campaign',async t=>{
 const id='pev_0000000000000001'
 const original=fakeStripe.products.retrieve
 const create=fakeStripe.checkout.sessions.create
 t.after(()=>{fakeStripe.products.retrieve=original;fakeStripe.checkout.sessions.create=create})
 premiumResult={data:null,error:null}
 subscriptionResultsByCustomer=null
 subscriptionResult={data:[]}
 metadataCustomers=[]
 emailCustomers=[]
 openSessionResult={data:[]}
 const config={...require('../lib/promotions').initial,start:'2026-01-01',end:'2099-12-31',name:'Otra',annualCoupon:'new-coupon'}
 fakeStripe.products.retrieve=async()=>({metadata:{bienvenida2027:'{"enabled":false}',[id]:JSON.stringify(config)}})
 let sent
 fakeStripe.checkout.sessions.create=async params=>{
  sent=params
  return {id:'cs_test',amount_total:3499,currency:'eur',url:'https://checkout.stripe.test/session'}
 }
 const req=createRequest()
 req.body.amount=3499
 req.body.campaign='bienvenida2027'
 const res=createResponse()
 await checkoutHandler(req,res)
 assert.equal(res.statusCode,200)
 assert.equal(sent.metadata.campaign,id)
 assert.equal(sent.subscription_data.metadata.campaign,id)
 assert.equal(sent.discounts[0].coupon,'new-coupon')
})

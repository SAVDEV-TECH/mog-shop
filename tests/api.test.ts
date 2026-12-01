import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import {
  OrderError,
  createPaystackCheckout,
  completePaystackCheckout,
  placeCashOnDeliveryOrder,
} from '@/lib/orders';
import { resetRateLimitsForTests } from '@/lib/rateLimit';
import { POST as checkoutPaystackPOST } from '@/app/api/checkout/paystack/route';
import { POST as webhookPOST } from '@/app/api/paystack/webhook/route';
import { GET as getOrderGET } from '@/app/api/orders/[id]/route';
import { POST as cancelOrderPOST } from '@/app/api/orders/[id]/cancel/route';
import { PATCH as statusOrderPATCH } from '@/app/api/orders/[id]/status/route';
import { POST as validateCouponPOST } from '@/app/api/coupons/validate/route';
import { POST as sendNotificationPOST } from '@/app/api/send-notification/route';
import {
  GET as getProductGET,
  PATCH as patchProductPATCH,
  DELETE as deleteProductDELETE,
} from '@/app/api/products/[id]/route';
import { POST as postReviewPOST } from '@/app/api/products/[id]/reviews/route';

// ─────────────────────── In-memory Firestore & Auth mock ───────────────────────

type DocData = Record<string, any>;
const store = new Map<string, Map<string, DocData>>();
let idCounter = 0;

function getCollectionMap(colPath: string): Map<string, DocData> {
  let col = store.get(colPath);
  if (!col) {
    col = new Map();
    store.set(colPath, col);
  }
  return col;
}

function clone<T>(val: T): T {
  if (val === null || val === undefined) return val;
  return structuredClone(val);
}

function resolveSentinelValues(obj: DocData): DocData {
  const out: DocData = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object' && v.constructor?.name === 'ServerTimestampTransform') {
      out[k] = { toDate: () => new Date('2026-12-01T12:00:00Z') };
    } else {
      out[k] = v;
    }
  }
  return out;
}

function makeDocRef(colPath: string, docId?: string) {
  const id = docId || `doc_${++idCounter}`;
  const fullPath = `${colPath}/${id}`;
  const ref = {
    id,
    path: fullPath,
    collection: (subCol: string) => makeCollection(`${fullPath}/${subCol}`),
    async get() {
      const col = getCollectionMap(colPath);
      const raw = col.get(id);
      return {
        id,
        ref,
        exists: raw !== undefined,
        data: () => (raw !== undefined ? clone(raw) : undefined),
      };
    },
    async set(data: DocData) {
      const col = getCollectionMap(colPath);
      col.set(id, resolveSentinelValues(clone(data)));
    },
    async update(patch: DocData) {
      const col = getCollectionMap(colPath);
      const existing = col.get(id);
      if (!existing) throw new Error(`Document ${fullPath} does not exist`);
      col.set(id, { ...existing, ...resolveSentinelValues(clone(patch)) });
    },
    async delete() {
      const col = getCollectionMap(colPath);
      col.delete(id);
    },
  };
  return ref;
}

function makeCollection(colPath: string) {
  return {
    doc: (docId?: string) => makeDocRef(colPath, docId),
    async get() {
      const col = getCollectionMap(colPath);
      const docs = Array.from(col.entries()).map(([id, data]) => ({
        id,
        ref: makeDocRef(colPath, id),
        exists: true,
        data: () => clone(data),
      }));
      return { docs, empty: docs.length === 0 };
    },
    where: (field: string, op: string, value: any) => ({
      limit: (n: number) => ({
        async get() {
          const col = getCollectionMap(colPath);
          const docs: any[] = [];
          for (const [id, data] of Array.from(col.entries())) {
            if (op === '==' && data[field] === value) {
              docs.push({
                id,
                ref: makeDocRef(colPath, id),
                exists: true,
                data: () => clone(data),
              });
              if (docs.length >= n) break;
            }
          }
          return { docs, empty: docs.length === 0 };
        },
      }),
    }),
  };
}

// Serialize transactions just like Firestore's optimistic concurrency control
let txLock = Promise.resolve();
async function runTransactionMock<T>(fn: (tx: any) => Promise<T>): Promise<T> {
  const prev = txLock;
  let release!: () => void;
  txLock = new Promise<void>((r) => (release = r));
  await prev;
  try {
    const stagedWrites: (() => Promise<void>)[] = [];
    let writeStarted = false;
    const tx = {
      async get(refOrQuery: any) {
        if (writeStarted) {
          throw new Error('Firestore transactions require all reads to be executed before all writes.');
        }
        return refOrQuery.get();
      },
      set(ref: any, data: DocData) {
        writeStarted = true;
        stagedWrites.push(() => ref.set(data));
      },
      update(ref: any, patch: DocData) {
        writeStarted = true;
        stagedWrites.push(() => ref.update(patch));
      },
    };
    const result = await fn(tx);
    for (const op of stagedWrites) {
      await op();
    }
    return result;
  } finally {
    release();
  }
}

(adminDb as any).collection = makeCollection;
(adminDb as any).runTransaction = runTransactionMock;

const mockTokens = new Map<string, { uid: string; email: string; name?: string; admin?: boolean }>();
(adminAuth as any).verifyIdToken = async (token: string) => {
  const user = mockTokens.get(token);
  if (!user) throw new Error('Invalid token');
  return user;
};

// Mock Paystack API via global.fetch
const paystackTransactions = new Map<string, { status: string; amount: number; currency: string; gateway_response?: string }>();
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input.url;
  const m = url.match(/https:\/\/api\.paystack\.co\/transaction\/verify\/(.+)$/);
  if (m && m[1]) {
    const ref = decodeURIComponent(m[1]);
    const tx = paystackTransactions.get(ref);
    if (!tx) {
      return new Response(JSON.stringify({ status: false, message: 'Transaction reference not found' }), { status: 404 });
    }
    return new Response(
      JSON.stringify({
        status: true,
        data: {
          reference: ref,
          status: tx.status,
          amount: tx.amount,
          currency: tx.currency,
          gateway_response: tx.gateway_response || (tx.status === 'success' ? 'Approved' : 'Declined'),
        },
      }),
      { status: 200 }
    );
  }
  return originalFetch(input, init);
}) as typeof fetch;

// ─────────────────────── Seed test data ───────────────────────

function resetSeed() {
  store.clear();
  paystackTransactions.clear();
  mockTokens.clear();
  resetRateLimitsForTests();
  mockTokens.set('user_token_1', { uid: 'uid_alice', email: 'alice@example.com', name: 'Alice' });
  mockTokens.set('user_token_2', { uid: 'uid_bob', email: 'bob@example.com', name: 'Bob' });
  mockTokens.set('admin_token', { uid: 'uid_admin', email: 'savde388@gmail.com', admin: true });

  getCollectionMap('settings').set('storeConfig', { deliveryFee: 2500 });
  getCollectionMap('products').set('prod_rice', {
    name: '50kg Parboiled Rice',
    price: 75000,
    wholesalePrice: 70000,
    minWholesaleQty: 5,
    stock: 10,
    category: 'Grains',
    imageUrl: 'https://res.cloudinary.com/demo/rice.jpg',
  });
  getCollectionMap('products').set('prod_oil', {
    name: '5L Vegetable Oil',
    price: 12000,
    stock: 2,
    category: 'Oils',
    imageUrl: 'https://res.cloudinary.com/demo/oil.jpg',
  });
}

const sampleCustomer = {
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '08012345678',
  address: '42 Choba Road',
  city: 'Port Harcourt',
  state: 'Rivers',
};

process.env['PAYSTACK_SECRET_KEY'] = 'sk_test_mogshop_secret_12345';

// ─────────────────────── Test Runner ───────────────────────

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  resetSeed();
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

async function main() {
  console.log('Running MogShop API & Security Test Suite...\n');

  await test('1. Server-side pricing ignores tampered client prices and applies wholesale tiers & store deliveryFee', async () => {
    const checkout = await createPaystackCheckout(
      [
        { id: 'prod_rice', name: 'Rice', price: 1, quantity: 5 },
        { id: 'prod_oil', name: 'Oil', price: 1, quantity: 1 },
      ],
      sampleCustomer,
      null
    );
    assert.equal(checkout.quote.subtotal, 362000);
    assert.equal(checkout.quote.deliveryFee, 2500);
    assert.equal(checkout.quote.total, 364500);
    assert.equal(checkout.amountKobo, 36450000);
    assert.match(checkout.reference, /^MOG_\d+_[0-9a-f]{16}$/);
  });

  await test('2. Paystack reference replay protection: concurrent completions create ONE order and decrement stock ONCE', async () => {
    const checkout = await createPaystackCheckout(
      [{ id: 'prod_rice', quantity: 2 }],
      sampleCustomer,
      'Bearer user_token_1'
    );
    paystackTransactions.set(checkout.reference, {
      status: 'success',
      amount: checkout.amountKobo,
      currency: 'NGN',
    });

    const [first, second, third] = await Promise.all([
      completePaystackCheckout(checkout.reference),
      completePaystackCheckout(checkout.reference),
      completePaystackCheckout(checkout.reference),
    ]);

    assert.equal(first.orderId, second.orderId);
    assert.equal(second.orderId, third.orderId);
    assert.equal([first.created, second.created, third.created].filter(Boolean).length, 1);
    assert.equal(getCollectionMap('orders').size, 1);
    assert.equal(getCollectionMap('products').get('prod_rice')!['stock'], 8);
  });

  await test('3. Webhook recovery when customer closes browser tab after paying', async () => {
    const initReq = new NextRequest('http://localhost:3000/api/checkout/paystack', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [{ id: 'prod_oil', quantity: 1 }],
        customerInfo: sampleCustomer,
      }),
    });
    const initRes = await checkoutPaystackPOST(initReq);
    assert.equal(initRes.status, 200);
    const { reference, amountKobo } = await initRes.json();

    paystackTransactions.set(reference, {
      status: 'success',
      amount: amountKobo,
      currency: 'NGN',
    });

    const payload = JSON.stringify({ event: 'charge.success', data: { reference } });
    const sig = crypto.createHmac('sha512', process.env['PAYSTACK_SECRET_KEY']!).update(payload).digest('hex');
    const whReq = new NextRequest('http://localhost:3000/api/paystack/webhook', {
      method: 'POST',
      headers: { 'x-paystack-signature': sig, 'content-type': 'application/json' },
      body: payload,
    });
    const whRes = await webhookPOST(whReq);
    assert.equal(whRes.status, 200);
    const whData = await whRes.json();
    assert.equal(whData.received, true);
    assert.ok(whData.orderId);

    const savedOrder = getCollectionMap('orders').get(whData.orderId)!;
    assert.equal(savedOrder['status'], 'paid');
    assert.equal(savedOrder['total'], 14500);
    assert.equal(getCollectionMap('products').get('prod_oil')!['stock'], 1);
  });

  await test('4. Paid order with concurrent stock depletion is preserved and flagged stockShortfall', async () => {
    const checkout = await createPaystackCheckout(
      [{ id: 'prod_oil', quantity: 2 }],
      sampleCustomer,
      null
    );
    getCollectionMap('products').get('prod_oil')!['stock'] = 1;
    paystackTransactions.set(checkout.reference, {
      status: 'success',
      amount: checkout.amountKobo,
      currency: 'NGN',
    });

    const placed = await completePaystackCheckout(checkout.reference);
    assert.equal(placed.created, true);
    const savedOrder = getCollectionMap('orders').get(placed.orderId)!;
    assert.equal(savedOrder['status'], 'paid');
    assert.equal(savedOrder['stockShortfall'], true);
    assert.equal(getCollectionMap('products').get('prod_oil')!['stock'], 0);
  });

  await test('5. Underpayment / amount mismatch is rejected with 402 and creates no order', async () => {
    const checkout = await createPaystackCheckout(
      [{ id: 'prod_rice', quantity: 1 }],
      sampleCustomer,
      null
    );
    paystackTransactions.set(checkout.reference, {
      status: 'success',
      amount: checkout.amountKobo - 1000,
      currency: 'NGN',
    });

    await assert.rejects(
      () => completePaystackCheckout(checkout.reference),
      (err: any) => err instanceof OrderError && err.status === 402
    );
    assert.equal(getCollectionMap('orders').size, 0);
  });

  await test('6. Legacy pre-migration paymentReference in orders collection cannot be replayed', async () => {
    getCollectionMap('orders').set('legacy_order_1', {
      userId: 'guest',
      total: 14500,
      paymentMethod: 'paystack',
      paymentReference: 'ORD_LEGACY_999999',
      status: 'paid',
    });
    paystackTransactions.set('ORD_LEGACY_999999', {
      status: 'success',
      amount: 14500 * 100,
      currency: 'NGN',
    });

    const replay = await completePaystackCheckout('ORD_LEGACY_999999', {
      rawItems: [{ id: 'prod_oil', quantity: 1 }],
      rawCustomerInfo: sampleCustomer,
      authorizationHeader: null,
    });
    assert.equal(replay.created, false);
    assert.equal(replay.orderId, 'legacy_order_1');
    assert.equal(getCollectionMap('orders').size, 1);
  });

  await test('7. Guest order privacy: receipt requires valid accessToken, signed-in owner UID, or admin token', async () => {
    const guestOrder = await placeCashOnDeliveryOrder([{ id: 'prod_oil', quantity: 1 }], sampleCustomer, null);
    const userOrder = await placeCashOnDeliveryOrder([{ id: 'prod_oil', quantity: 1 }], sampleCustomer, 'Bearer user_token_1');

    const noTokenRes = await getOrderGET(
      new NextRequest(`http://localhost:3000/api/orders/${guestOrder.orderId}`),
      { params: Promise.resolve({ id: guestOrder.orderId }) }
    );
    assert.equal(noTokenRes.status, 404);

    const validTokenRes = await getOrderGET(
      new NextRequest(`http://localhost:3000/api/orders/${guestOrder.orderId}?token=${guestOrder.accessToken}`),
      { params: Promise.resolve({ id: guestOrder.orderId }) }
    );
    assert.equal(validTokenRes.status, 200);

    const bobRes = await getOrderGET(
      new NextRequest(`http://localhost:3000/api/orders/${userOrder.orderId}`, {
        headers: { Authorization: 'Bearer user_token_2' },
      }),
      { params: Promise.resolve({ id: userOrder.orderId }) }
    );
    assert.equal(bobRes.status, 404);

    const aliceRes = await getOrderGET(
      new NextRequest(`http://localhost:3000/api/orders/${userOrder.orderId}`, {
        headers: { Authorization: 'Bearer user_token_1' },
      }),
      { params: Promise.resolve({ id: userOrder.orderId }) }
    );
    assert.equal(aliceRes.status, 200);

    const adminRes = await getOrderGET(
      new NextRequest(`http://localhost:3000/api/orders/${guestOrder.orderId}`, {
        headers: { Authorization: 'Bearer admin_token' },
      }),
      { params: Promise.resolve({ id: guestOrder.orderId }) }
    );
    assert.equal(adminRes.status, 200);
  });

  await test('8. Notification endpoint blocks unauthenticated and non-admin callers, allows admin', async () => {
    const body = JSON.stringify({
      isGuest: true,
      userEmail: 'victim@example.com',
      orderDetails: { id: '123', items: [{ name: 'Rice', quantity: 1, price: 1000 }], total: 1000, paymentMethod: 'pod' },
    });

    const unauthRes = await sendNotificationPOST(
      new NextRequest('http://localhost:3000/api/send-notification', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    );
    assert.equal(unauthRes.status, 401);

    const nonAdminRes = await sendNotificationPOST(
      new NextRequest('http://localhost:3000/api/send-notification', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_1' },
        body,
      })
    );
    assert.equal(nonAdminRes.status, 401);

    const adminRes = await sendNotificationPOST(
      new NextRequest('http://localhost:3000/api/send-notification', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer admin_token' },
        body,
      })
    );
    assert.equal(adminRes.status, 200);
  });

  await test('9. Promo codes validate subtotal rules and apply server-verified discounts to checkout', async () => {
    const welcomeRes = await validateCouponPOST(
      new NextRequest('http://localhost:3000/api/coupons/validate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'welcome10', subtotal: 75000 }),
      })
    );
    assert.equal(welcomeRes.status, 200);
    const welcomeBody = await welcomeRes.json();
    assert.equal(welcomeBody.valid, true);
    assert.equal(welcomeBody.code, 'WELCOME10');
    assert.equal(welcomeBody.discount, 5000);

    const lowSubRes = await validateCouponPOST(
      new NextRequest('http://localhost:3000/api/coupons/validate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'MOG500', subtotal: 2000 }),
      })
    );
    assert.equal(lowSubRes.status, 400);
  });

  await test('10. Pending order cancellation atomically restores product stock and enforces ownership/status rules', async () => {
    const aliceOrder = await placeCashOnDeliveryOrder([{ id: 'prod_rice', quantity: 2 }], sampleCustomer, 'Bearer user_token_1');
    assert.equal(getCollectionMap('products').get('prod_rice')!['stock'], 8);

    const bobCancelRes = await cancelOrderPOST(
      new NextRequest(`http://localhost:3000/api/orders/${aliceOrder.orderId}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_2' },
      }),
      { params: Promise.resolve({ id: aliceOrder.orderId }) }
    );
    assert.equal(bobCancelRes.status, 404);

    const aliceCancelRes = await cancelOrderPOST(
      new NextRequest(`http://localhost:3000/api/orders/${aliceOrder.orderId}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_1' },
      }),
      { params: Promise.resolve({ id: aliceOrder.orderId }) }
    );
    assert.equal(aliceCancelRes.status, 200);
    assert.equal(getCollectionMap('products').get('prod_rice')!['stock'], 10);

    // Paid order cannot be self-cancelled by non-admin
    const checkout = await createPaystackCheckout([{ id: 'prod_oil', quantity: 1 }], sampleCustomer, 'Bearer user_token_1');
    paystackTransactions.set(checkout.reference, { status: 'success', amount: checkout.amountKobo, currency: 'NGN' });
    const paidOrder = await completePaystackCheckout(checkout.reference);
    const cancelPaidRes = await cancelOrderPOST(
      new NextRequest(`http://localhost:3000/api/orders/${paidOrder.orderId}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_1' },
      }),
      { params: Promise.resolve({ id: paidOrder.orderId }) }
    );
    assert.equal(cancelPaidRes.status, 409);
  });

  await test('11. Coupon maxUses and expiresAt are enforced and usedCount increments atomically', async () => {
    // Expired coupon is rejected
    getCollectionMap('coupons').set('OLD2020', {
      type: 'fixed',
      value: 1000,
      expiresAt: '2020-01-01T00:00:00Z',
      active: true,
    });
    const expRes = await validateCouponPOST(
      new NextRequest('http://localhost:3000/api/coupons/validate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'OLD2020', subtotal: 20000 }),
      })
    );
    assert.equal(expRes.status, 400);

    // Single-use coupon succeeds once, then rejects second use
    getCollectionMap('coupons').set('ONCE1000', {
      type: 'fixed',
      value: 1000,
      maxUses: 1,
      usedCount: 0,
      active: true,
    });
    const order = await placeCashOnDeliveryOrder([{ id: 'prod_rice', quantity: 1 }], sampleCustomer, 'Bearer user_token_1', 'ONCE1000');
    assert.equal(order.total, 76500); // 75,000 - 1,000 + 2,500
    assert.equal(getCollectionMap('coupons').get('ONCE1000')!['usedCount'], 1);

    await assert.rejects(
      () => placeCashOnDeliveryOrder([{ id: 'prod_rice', quantity: 1 }], sampleCustomer, 'Bearer user_token_2', 'ONCE1000'),
      (err: any) => err instanceof OrderError && /usage limit/.test(err.message)
    );
  });

  await test('12. Admin PATCH /api/orders/:id/status enforces admin auth and restores stock on cancel', async () => {
    const order = await placeCashOnDeliveryOrder([{ id: 'prod_rice', quantity: 3 }], sampleCustomer, 'Bearer user_token_1');
    assert.equal(getCollectionMap('products').get('prod_rice')!['stock'], 7);

    // Non-admin rejected
    const userRes = await statusOrderPATCH(
      new NextRequest(`http://localhost:3000/api/orders/${order.orderId}/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_1' },
        body: JSON.stringify({ status: 'shipped' }),
      }),
      { params: Promise.resolve({ id: order.orderId }) }
    );
    assert.equal(userRes.status, 401);

    // Admin transitions to shipped
    const shipRes = await statusOrderPATCH(
      new NextRequest(`http://localhost:3000/api/orders/${order.orderId}/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer admin_token' },
        body: JSON.stringify({ status: 'shipped' }),
      }),
      { params: Promise.resolve({ id: order.orderId }) }
    );
    assert.equal(shipRes.status, 200);
    assert.equal(getCollectionMap('orders').get(order.orderId)!['status'], 'shipped');

    // Admin transitions to cancelled -> restores stock back to 10
    const cancelRes = await statusOrderPATCH(
      new NextRequest(`http://localhost:3000/api/orders/${order.orderId}/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer admin_token' },
        body: JSON.stringify({ status: 'cancelled' }),
      }),
      { params: Promise.resolve({ id: order.orderId }) }
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(getCollectionMap('products').get('prod_rice')!['stock'], 10);
  });

  await test('13. /api/products/:id supports public GET and admin-only PATCH & DELETE', async () => {
    const getRes = await getProductGET(
      new NextRequest('http://localhost:3000/api/products/prod_rice'),
      { params: Promise.resolve({ id: 'prod_rice' }) }
    );
    assert.equal(getRes.status, 200);
    const prod = await getRes.json();
    assert.equal(prod.name, '50kg Parboiled Rice');

    const unauthPatch = await patchProductPATCH(
      new NextRequest('http://localhost:3000/api/products/prod_rice', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_1' },
        body: JSON.stringify({ price: 1 }),
      }),
      { params: Promise.resolve({ id: 'prod_rice' }) }
    );
    assert.equal(unauthPatch.status, 401);

    const adminPatch = await patchProductPATCH(
      new NextRequest('http://localhost:3000/api/products/prod_rice', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer admin_token' },
        body: JSON.stringify({ price: 78000, stock: 25 }),
      }),
      { params: Promise.resolve({ id: 'prod_rice' }) }
    );
    assert.equal(adminPatch.status, 200);
    assert.equal(getCollectionMap('products').get('prod_rice')!['price'], 78000);
    assert.equal(getCollectionMap('products').get('prod_rice')!['stock'], 25);

    const adminDel = await deleteProductDELETE(
      new NextRequest('http://localhost:3000/api/products/prod_oil', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer admin_token' },
      }),
      { params: Promise.resolve({ id: 'prod_oil' }) }
    );
    assert.equal(adminDel.status, 200);
    assert.equal(getCollectionMap('products').has('prod_oil'), false);
  });

  await test('14. Server-side product reviews verify buyers and compute product rating aggregates', async () => {
    // Alice buys prod_rice
    await placeCashOnDeliveryOrder([{ id: 'prod_rice', quantity: 1 }], sampleCustomer, 'Bearer user_token_1');

    // Unauthenticated review blocked
    const unauthRes = await postReviewPOST(
      new NextRequest('http://localhost:3000/api/products/prod_rice/reviews', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rating: 5, comment: 'Great!' }),
      }),
      { params: Promise.resolve({ id: 'prod_rice' }) }
    );
    assert.equal(unauthRes.status, 401);

    // Alice's review -> verifiedPurchase: true
    const aliceRes = await postReviewPOST(
      new NextRequest('http://localhost:3000/api/products/prod_rice/reviews', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_1' },
        body: JSON.stringify({ rating: 5, comment: 'Clean grains, fast delivery!' }),
      }),
      { params: Promise.resolve({ id: 'prod_rice' }) }
    );
    assert.equal(aliceRes.status, 201);
    const aliceBody = await aliceRes.json();
    assert.equal(aliceBody.review.verifiedPurchase, true);
    assert.equal(aliceBody.productRating.rating, 5);
    assert.equal(aliceBody.productRating.reviewCount, 1);

    // Bob (did not buy) -> verifiedPurchase: false, avg rating becomes (5 + 3) / 2 = 4
    const bobRes = await postReviewPOST(
      new NextRequest('http://localhost:3000/api/products/prod_rice/reviews', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer user_token_2' },
        body: JSON.stringify({ rating: 3, comment: 'Looks good from the photos.' }),
      }),
      { params: Promise.resolve({ id: 'prod_rice' }) }
    );
    assert.equal(bobRes.status, 201);
    const bobBody = await bobRes.json();
    assert.equal(bobBody.review.verifiedPurchase, false);
    assert.equal(bobBody.productRating.rating, 4);
    assert.equal(bobBody.productRating.reviewCount, 2);
    assert.equal(getCollectionMap('products').get('prod_rice')!['rating'], 4);
    assert.equal(getCollectionMap('products').get('prod_rice')!['reviewCount'], 2);
  });

  await test('15. Rate limiting blocks bursts on /api/coupons/validate with HTTP 429', async () => {
    let lastStatus = 200;
    for (let i = 0; i < 21; i++) {
      const res = await validateCouponPOST(
        new NextRequest('http://localhost:3000/api/coupons/validate', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.99' },
          body: JSON.stringify({ code: 'WELCOME10', subtotal: 10000 }),
        })
      );
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429);
  });

  console.log(`\nAll ${passed} integration tests passed!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

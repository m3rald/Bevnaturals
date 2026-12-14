import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let testEnv: RulesTestEnvironment;

function validOrderPayload(orderNumber = 'BN-1041-ABCD') {
  return {
    id: orderNumber,
    orderNumber,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    clientCreatedAt: new Date().toISOString(),
    status: 'awaiting_payment',
    paymentMethod: 'opay',
    paymentReference: `BN-OP-${Date.now()}-AB12`,
    paymentChannel: 'OPAY TRANSFER · 6419555143',
    customer: {
      fullName: 'Adebisi Ogunleye',
      email: 'adebisi@example.com',
      phone: '08030001111',
    },
    shipping: {
      address: '14 Bodija Estate',
      city: 'Ibadan',
      state: 'Oyo State',
      regionId: 'ibadan',
      regionLabel: 'Ibadan Delivery & Pick Up',
      methodId: 'doorstep',
      methodLabel: 'Ibadan Doorstep Delivery',
      note: 'Call at gate',
    },
    items: [
      {
        productId: 'chebe-hair-butter',
        productName: 'Chebe Whipped Hair Butter',
        variantId: '250g',
        sizeLabel: '250g',
        unitPriceNgn: 8500,
        quantity: 1,
        lineTotalNgn: 8500,
      },
    ],
    subtotalNgn: 8500,
    discountNgn: 850,
    discountLabel: '10% Launch Week Off (Products)',
    deliveryFeeNgn: 2000,
    totalNgn: 9650,
    studioNote: '',
    verificationCode: 'KRMQ',
    source: 'store',
  };
}

describe('Bev Naturals Firestore Security Rules — Dirty Dozen', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'steel-victory-f94dm',
      firestore: {
        rules: fs.readFileSync('firestore.rules', 'utf8'),
      },
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'orders', 'BN-1041-ABCD'), {
        ...validOrderPayload('BN-1041-ABCD'),
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });
  });

  it('1. Blocks unauthenticated PII reads (get & list) on orders', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(guestDb, 'orders', 'BN-1041-ABCD')));
    await assertFails(getDocs(collection(guestDb, 'orders')));
  });

  it('2. Blocks non-admin signed-in users from reading orders', async () => {
    const userDb = testEnv
      .authenticatedContext('user-1', { email: 'attacker@gmail.com', email_verified: true })
      .firestore();
    await assertFails(getDoc(doc(userDb, 'orders', 'BN-1041-ABCD')));
    await assertFails(getDocs(collection(userDb, 'orders')));
  });

  it('3. Blocks unverified admin email spoof attacks', async () => {
    const spoofDb = testEnv
      .authenticatedContext('spoof-1', { email: 'adereb18@gmail.com', email_verified: false })
      .firestore();
    await assertFails(getDocs(collection(spoofDb, 'orders')));
  });

  it('4. Blocks shadow field injection on order create', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(guestDb, 'orders', 'BN-1041-GHOST'), {
        ...validOrderPayload('BN-1041-GHOST'),
        isAdminBypass: true,
      })
    );
  });

  it('5. Blocks status skipping for manual OPay orders on create', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(guestDb, 'orders', 'BN-1041-FREE'), {
        ...validOrderPayload('BN-1041-FREE'),
        status: 'shipped',
      })
    );
  });

  it('6. Blocks client-forged createdAt timestamps', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(guestDb, 'orders', 'BN-1041-TIME'), {
        ...validOrderPayload('BN-1041-TIME'),
        createdAt: Timestamp.fromMillis(0),
      })
    );
  });

  it('7. Blocks ID poisoning and mismatched orderNumber fields', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(guestDb, 'orders', 'BN-1041-AAA'), {
        ...validOrderPayload('BN-1041-BBB'),
      })
    );
  });

  it('8. Blocks oversized string payloads (Denial of Wallet)', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    const payload = validOrderPayload('BN-1041-BIG');
    payload.customer.fullName = 'A'.repeat(1000);
    await assertFails(setDoc(doc(guestDb, 'orders', 'BN-1041-BIG'), payload));
  });

  it('9. Blocks empty or malformed items arrays', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(guestDb, 'orders', 'BN-1041-EMPTY'), {
        ...validOrderPayload('BN-1041-EMPTY'),
        items: [],
      })
    );
  });

  it('10. Blocks guest updates to existing orders', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      updateDoc(doc(guestDb, 'orders', 'BN-1041-ABCD'), {
        status: 'paid',
        totalNgn: 1,
      })
    );
  });

  it('11. Blocks orphaned or mismatched code-copy records', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(guestDb, 'order_code_copies', 'NONEXISTENT'), {
        orderNumber: 'NONEXISTENT',
        verificationCode: 'KRMQ',
        copiedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(guestDb, 'order_code_copies', 'BN-1041-ABCD'), {
        orderNumber: 'BN-1041-ABCD',
        verificationCode: 'ZZZZ',
        copiedAt: serverTimestamp(),
      })
    );
  });

  it('12. Blocks self-assigned admin privilege escalation', async () => {
    const userDb = testEnv
      .authenticatedContext('user-1', { email: 'user@gmail.com', email_verified: true })
      .firestore();
    await assertFails(
      setDoc(doc(userDb, 'admins', 'user-1'), {
        email: 'user@gmail.com',
        role: 'admin',
      })
    );
  });

  it('Allows valid guest checkout creation and verified admin reads', async () => {
    const guestDb = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(
      setDoc(doc(guestDb, 'orders', 'BN-1041-VALID'), validOrderPayload('BN-1041-VALID'))
    );

    const adminDb = testEnv
      .authenticatedContext('owner-1', { email: 'oplafem10@gmail.com', email_verified: true })
      .firestore();
    await assertSucceeds(getDocs(collection(adminDb, 'orders')));
  });
});

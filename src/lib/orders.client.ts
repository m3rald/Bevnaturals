import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { OperationType, auth, db, handleFirestoreError } from './firebase';
import type { Order, OrderLineItem, OrderStatus, PaymentMethod } from './types';

function sanitizeDocId(raw: string): string {
  const cleaned = (raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-');
  return cleaned.slice(0, 64) || `BN-${Date.now()}`;
}

function sanitizePaymentRef(raw: string, fallback: string): string {
  const cleaned = (raw || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '-');
  return (cleaned || fallback).slice(0, 120);
}

function clampString(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback.slice(0, maxLen);
  const trimmed = raw.trim();
  return (trimmed || fallback).slice(0, maxLen);
}

function clampNumber(raw: unknown, maxVal: number, fallback = 0): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(num, maxVal);
}

function buildSanitizedOrderDoc(order: Order) {
  const orderNumber = sanitizeDocId(order.orderNumber);
  const itemsSource = Array.isArray(order.items) ? order.items.slice(0, 50) : [];
  const items: OrderLineItem[] =
    itemsSource.length > 0
      ? itemsSource.map((item) => ({
          productId: clampString(item.productId, 80, 'item'),
          productName: clampString(item.productName, 160, 'Bev Naturals Product'),
          variantId: clampString(item.variantId, 80, 'default'),
          sizeLabel: clampString(item.sizeLabel, 60, 'Standard'),
          unitPriceNgn: clampNumber(item.unitPriceNgn, 10000000, 0),
          quantity: Math.max(1, Math.min(50, Math.round(Number(item.quantity) || 1))),
          lineTotalNgn: clampNumber(item.lineTotalNgn, 50000000, 0),
        }))
      : [
          {
            productId: 'order-item',
            productName: 'Bev Naturals Order',
            variantId: 'standard',
            sizeLabel: 'Standard',
            unitPriceNgn: clampNumber(order.subtotalNgn, 10000000, 0),
            quantity: 1,
            lineTotalNgn: clampNumber(order.subtotalNgn, 50000000, 0),
          },
        ];

  const subtotalNgn = clampNumber(order.subtotalNgn, 100000000, 0);
  const discountNgn = clampNumber(order.discountNgn, 100000000, 0);
  const deliveryFeeNgn = clampNumber(order.deliveryFeeNgn, 10000000, 0);
  const computedTotal = Math.max(0, subtotalNgn - discountNgn + deliveryFeeNgn);
  const totalNgn = clampNumber(order.totalNgn ?? computedTotal, 100000000, computedTotal);

  const shipping: Record<string, string> = {
    address: clampString(order.shipping?.address, 300, 'Address provided'),
    city: clampString(order.shipping?.city, 100, 'Ibadan'),
    state: clampString(order.shipping?.state, 80, 'Oyo State'),
    note: typeof order.shipping?.note === 'string' ? order.shipping.note.trim().slice(0, 500) : '',
  };

  if (order.shipping?.regionId) {
    shipping.regionId = clampString(order.shipping.regionId, 40);
  }
  if (order.shipping?.regionLabel) {
    shipping.regionLabel = clampString(order.shipping.regionLabel, 120);
  }
  if (order.shipping?.methodId) {
    shipping.methodId = clampString(order.shipping.methodId, 40);
  }
  if (order.shipping?.methodLabel) {
    shipping.methodLabel = clampString(order.shipping.methodLabel, 120);
  }

  const fullNameRaw = clampString(order.customer?.fullName, 120, 'Guest Customer');
  const fullName = fullNameRaw.length >= 2 ? fullNameRaw : 'Guest Customer';
  const emailRaw = clampString(order.customer?.email, 160, 'customer@bevnaturals.local');
  const email = emailRaw.length >= 3 ? emailRaw : 'customer@bevnaturals.local';
  const phoneRaw = clampString(order.customer?.phone, 40, '0000000');
  const phone = phoneRaw.length >= 7 ? phoneRaw : phoneRaw.padEnd(7, '0');

  const paymentMethod: PaymentMethod = order.paymentMethod === 'paystack' ? 'paystack' : 'opay';
  const status: OrderStatus = ['awaiting_payment', 'paid', 'preparing', 'shipped'].includes(
    order.status
  )
    ? order.status
    : 'awaiting_payment';

  const payload: Record<string, unknown> = {
    id: orderNumber,
    orderNumber,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    clientCreatedAt: clampString(order.createdAt, 64, new Date().toISOString()),
    status,
    paymentMethod,
    paymentReference: sanitizePaymentRef(order.paymentReference, orderNumber),
    paymentChannel: clampString(order.paymentChannel, 160, 'OPAY TRANSFER · 6419555143'),
    customer: {
      fullName,
      email,
      phone,
    },
    shipping,
    items,
    subtotalNgn,
    discountNgn,
    deliveryFeeNgn,
    totalNgn,
    studioNote: typeof order.studioNote === 'string' ? order.studioNote.trim().slice(0, 500) : '',
    source: order.source === 'paystack' ? 'paystack' : 'store',
  };

  if (order.discountLabel && order.discountLabel.trim()) {
    payload.discountLabel = order.discountLabel.trim().slice(0, 160);
  }

  const cleanCode = (order.verificationCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleanCode) {
    payload.verificationCode = cleanCode.slice(0, 16);
  }

  if (order.codeCopiedAt && order.codeCopiedAt.trim()) {
    payload.codeCopiedAt = order.codeCopiedAt.trim().slice(0, 64);
  }

  return { orderNumber, payload };
}

function mapSnapshotToOrder(docId: string, data: Record<string, unknown>): Order {
  const createdTs = data.createdAt;
  const updatedTs = data.updatedAt;
  const createdIso =
    typeof data.clientCreatedAt === 'string' && data.clientCreatedAt
      ? data.clientCreatedAt
      : createdTs instanceof Timestamp
        ? createdTs.toDate().toISOString()
        : new Date().toISOString();
  const updatedIso =
    updatedTs instanceof Timestamp ? updatedTs.toDate().toISOString() : createdIso;

  const customer = (data.customer || {}) as Record<string, unknown>;
  const shipping = (data.shipping || {}) as Record<string, unknown>;
  const items = Array.isArray(data.items) ? (data.items as OrderLineItem[]) : [];

  return {
    id: String(data.id || docId),
    orderNumber: String(data.orderNumber || docId),
    createdAt: createdIso,
    updatedAt: updatedIso,
    status: (data.status as OrderStatus) || 'awaiting_payment',
    paymentMethod: (data.paymentMethod as PaymentMethod) || 'opay',
    paymentReference: String(data.paymentReference || docId),
    paymentChannel: String(data.paymentChannel || 'OPAY TRANSFER'),
    customer: {
      fullName: String(customer.fullName || ''),
      email: String(customer.email || ''),
      phone: String(customer.phone || ''),
    },
    shipping: {
      address: String(shipping.address || ''),
      city: String(shipping.city || ''),
      state: String(shipping.state || ''),
      regionId: shipping.regionId ? (String(shipping.regionId) as Order['shipping']['regionId']) : undefined,
      regionLabel: shipping.regionLabel ? String(shipping.regionLabel) : undefined,
      methodId: shipping.methodId ? (String(shipping.methodId) as Order['shipping']['methodId']) : undefined,
      methodLabel: shipping.methodLabel ? String(shipping.methodLabel) : undefined,
      note: String(shipping.note || ''),
    },
    items,
    subtotalNgn: Number(data.subtotalNgn || 0),
    discountNgn: typeof data.discountNgn === 'number' ? data.discountNgn : 0,
    discountLabel: typeof data.discountLabel === 'string' ? data.discountLabel : undefined,
    deliveryFeeNgn: typeof data.deliveryFeeNgn === 'number' ? data.deliveryFeeNgn : 0,
    totalNgn: typeof data.totalNgn === 'number' ? data.totalNgn : undefined,
    studioNote: String(data.studioNote || ''),
    verificationCode:
      typeof data.verificationCode === 'string' ? data.verificationCode : undefined,
    codeCopiedAt: typeof data.codeCopiedAt === 'string' ? data.codeCopiedAt : undefined,
    source: data.source === 'paystack' ? 'paystack' : 'store',
  };
}

export function normalizeOrderQuery(raw: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/^ORDER\s*(?:NO\.?|NUMBER|#)?\s*/i, '')
    .replace(/^#/, '')
    .replace(/\s+/g, '');
}

export async function persistOrderToFirestore(order: Order): Promise<void> {
  const { orderNumber, payload } = buildSanitizedOrderDoc(order);
  const path = `orders/${orderNumber}`;
  try {
    await setDoc(doc(db, 'orders', orderNumber), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistOrderToFirestoreWithRetry(
  order: Order,
  maxAttempts = 3
): Promise<{ ok: true } | { ok: false; error: string }> {
  let lastError = 'Unable to save order to cloud database.';
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await persistOrderToFirestore(order);
      return { ok: true };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }
  }
  return { ok: false, error: lastError };
}

export async function recordOrderCodeCopyInFirestore(
  orderNumber: string,
  verificationCode: string
): Promise<void> {
  const cleanOrderNum = sanitizeDocId(orderNumber);
  const cleanCode = verificationCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  if (!cleanCode) return;
  const path = `order_code_copies/${cleanOrderNum}`;
  try {
    await setDoc(doc(db, 'order_code_copies', cleanOrderNum), {
      orderNumber: cleanOrderNum,
      verificationCode: cleanCode,
      copiedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchFirestoreOrders(limitCount = 200): Promise<Order[]> {
  if (!auth.currentUser) return [];
  const path = 'orders';
  try {
    const q = query(
      collection(db, 'orders'),
      orderBy('createdAt', 'desc'),
      limit(limitCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapSnapshotToOrder(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function lookupFirestoreOrder(rawQuery: string): Promise<Order | null> {
  if (!auth.currentUser) return null;
  const upper = normalizeOrderQuery(rawQuery);
  if (!upper) return null;

  // 1. Direct lookup by document ID (Order Number)
  if (/^[A-Z0-9_-]{4,64}$/.test(upper)) {
    const directPath = `orders/${upper}`;
    try {
      const snap = await getDoc(doc(db, 'orders', upper));
      if (snap.exists()) {
        return mapSnapshotToOrder(snap.id, snap.data() as Record<string, unknown>);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, directPath);
    }
  }

  // 2. Lookup by 4-letter verification code or orderNumber field
  const listPath = 'orders';
  try {
    const byCodeQuery = query(
      collection(db, 'orders'),
      where('verificationCode', '==', upper),
      limit(1)
    );
    const codeSnap = await getDocs(byCodeQuery);
    if (!codeSnap.empty) {
      const first = codeSnap.docs[0];
      return mapSnapshotToOrder(first.id, first.data() as Record<string, unknown>);
    }

    const byNumberQuery = query(
      collection(db, 'orders'),
      where('orderNumber', '==', upper),
      limit(1)
    );
    const numberSnap = await getDocs(byNumberQuery);
    if (!numberSnap.empty) {
      const first = numberSnap.docs[0];
      return mapSnapshotToOrder(first.id, first.data() as Record<string, unknown>);
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, listPath);
  }
}

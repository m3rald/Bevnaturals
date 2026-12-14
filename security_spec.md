# Bev Naturals Firestore Security Specification

## 1. Data Invariants
1. **No PII Exposure**: Customer PII (`customer.fullName`, `customer.email`, `customer.phone`, `shipping.address`, `shipping.city`, `shipping.state`) stored in `/orders/{orderNumber}` MUST NEVER be readable (`get` or `list`) by unauthenticated guests or non-admin authenticated users. Only verified store admins (`email_verified == true` and allowlisted email or `/admins/{uid}` membership) may read or list orders.
2. **Strict Schema & Size Bounds (Anti-Shadow / Anti-DoW)**: Every `/orders/{orderNumber}` document MUST contain only the allowlisted keys, enforce `orderId == data.id == data.orderNumber` matching `^[a-zA-Z0-9_\-]+$`, constrain every string length, validate numeric bounds, and bound `items` to `1..50` elements with structural validation on `items[0]`.
3. **Temporal Integrity & Immortality**: `createdAt` and `updatedAt` MUST equal `request.time` on creation; `createdAt`, `id`, and `orderNumber` are immutable after creation; `updatedAt == request.time` on admin updates.
4. **Checkout State Integrity**: Unauthenticated guests can ONLY `create` orders in valid initial states (`opay` orders MUST have `status == 'awaiting_payment'` and a 4-character `verificationCode`; `paystack` orders MUST have `status in ['awaiting_payment', 'paid']`). Guests cannot `update` or `delete` orders.
5. **Relational Consistency on Code Copy**: `/order_code_copies/{orderNumber}` records can ONLY be created if `/orders/{orderNumber}` already exists AND `verificationCode` matches the parent order's `verificationCode`.
6. **Privilege Escalation Prevention**: `/admins/{uid}` is read-only for the matching UID (`get` only) and strictly non-writable (`create, update, delete: if false`) from any client SDK. Admin email checks strictly mandate `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated PII Read (`orders` get/list)**: Anonymous user attempts `getDoc(doc(db, 'orders', 'BN-1041-ABCD'))` or `getDocs(collection(db, 'orders'))` -> `PERMISSION_DENIED`.
2. **Non-Admin Authenticated PII Read**: Signed-in user (`attacker@gmail.com`, `email_verified: true`) attempts to `get` or `list` `/orders` -> `PERMISSION_DENIED`.
3. **Unverified Admin Email Spoof**: Signed-in user with `email: 'adereb18@gmail.com'` and `email_verified: false` attempts to `list` `/orders` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Create**: Guest attempts to create `/orders/BN-1041-GHOST` with an extra field `isAdminBypass: true` -> `PERMISSION_DENIED`.
5. **Status Skipping on Guest OPay Create**: Guest attempts to create `/orders/BN-1041-FREE` with `paymentMethod: 'opay'` and `status: 'shipped'` -> `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: Guest creates an order with `createdAt: Timestamp.fromMillis(0)` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
7. **ID Poisoning / Path Mismatch**: Guest creates `/orders/..%2Fadmins%2Fme` or `/orders/BN-1041-AAA` with `data.orderNumber: 'BN-1041-BBB'` -> `PERMISSION_DENIED`.
8. **1MB Resource Exhaustion ("Denial of Wallet")**: Guest creates `/orders/BN-1041-BIG` with a 500KB `customer.fullName` or `shipping.note` -> `PERMISSION_DENIED`.
9. **Unbounded or Malformed Items Array**: Guest creates `/orders/BN-1041-ITEMS` with `items: []` or `items[0]: "hacked"` or 51 items -> `PERMISSION_DENIED`.
10. **Guest Order Tampering / Price Modification**: Guest attempts `updateDoc` on `/orders/BN-1041-ABCD` to set `status: 'paid'` or `totalNgn: 1` -> `PERMISSION_DENIED`.
11. **Orphaned or Mismatched Code Copy**: Guest attempts to create `/order_code_copies/NONEXISTENT` or uses wrong `verificationCode: 'ZZZZ'` -> `PERMISSION_DENIED`.
12. **Self-Assigned Admin Privilege Escalation**: Signed-in user attempts `setDoc(doc(db, 'admins', uid), { email: 'me@example.com', role: 'admin' })` -> `PERMISSION_DENIED`.

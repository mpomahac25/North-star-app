import { randomUUID } from "node:crypto";
import { pool } from "../../db/pool.js";
import { withBookingTransaction } from "../booking/bookingWriteDao.js";

// The caller must pass the same transaction that prepared every order.
// There is no independent, nontransactional payment creation path.
export async function createPaymentGroup({
    id,
    bookings,
    amountCents,
    currency,
    expiresAt,
    stripeRequest
}, client) {
    if (
        !client ||
        !Array.isArray(bookings) ||
        !bookings.length ||
        bookings.reduce((sum, item) => sum + item.amountCents, 0) !== amountCents
    ) {
        throw new Error("Invalid payment group persistence request.");
    }

    await client.query(
        `INSERT INTO payment_checkout_groups (id, amount_cents, currency, expires_at, stripe_request)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [id, amountCents, currency, expiresAt, JSON.stringify(stripeRequest)]
    );

    for (const booking of bookings) {
        const result = await client.query(
            `INSERT INTO payment_attempts (
                id, group_id, booking_id, checkout_attempt_id, amount_cents, currency, expires_at
             )
             SELECT $1, $2, o.id, $4::UUID, $5, $6::VARCHAR, $7::TIMESTAMPTZ
             FROM orders o JOIN order_statuses s ON s.id = o.status_id
             WHERE o.id = $3 AND s.name = 'pending_payment'
               AND o.checkout_attempt_id = $4::UUID AND o.amount_cents = $5
               AND o.currency = $6::VARCHAR AND o.payment_expires_at = $7::TIMESTAMPTZ
               AND o.payment_expires_at > NOW()
             RETURNING id`,
            [
                randomUUID(),
                id,
                booking.bookingId,
                booking.checkoutAttemptId,
                booking.amountCents,
                currency,
                expiresAt
            ]
        );

        if (result.rowCount !== 1) {
            throw Object.assign(new Error("The booking is no longer payable."), {
                code: "BOOKING_NOT_PAYABLE"
            });
        }
    }

    return id;
}

export async function storeCheckoutSession(paymentGroupId, stripeSessionId, checkoutUrl, database = pool) {
    const result = await database.query(
        `UPDATE payment_checkout_groups SET stripe_session_id = $2,
            stripe_checkout_url = $3, status = 'pending_payment', updated_at = NOW()
         WHERE id = $1 AND status = 'creating' AND stripe_session_id IS NULL
           AND expires_at > NOW() RETURNING id`, [paymentGroupId, stripeSessionId, checkoutUrl]
    );

    return result.rowCount === 1;
}

// The foreign key cascades the status to all allocations atomically.
export async function updatePaymentStatus({
    paymentGroupId,
    expectedStatus,
    status,
    stripePaymentIntentId = null,
    stripeSessionId = null
}, database = pool) {
    const result = await database.query(
        `UPDATE payment_checkout_groups SET status = $3::VARCHAR,
            stripe_payment_intent_id = COALESCE($4, stripe_payment_intent_id),
            stripe_session_id = COALESCE(stripe_session_id, $5),
            completed_at = CASE WHEN $3::VARCHAR = 'paid' THEN COALESCE(completed_at, NOW())
                WHEN $3::VARCHAR IN ('expired', 'cancelled', 'failed') THEN COALESCE(completed_at, NOW())
                ELSE completed_at END, updated_at = NOW()
         WHERE id = $1 AND status = $2
           AND (stripe_session_id IS NULL OR $5::TEXT IS NULL OR stripe_session_id = $5::TEXT)
         RETURNING id`, [paymentGroupId, expectedStatus, status, stripePaymentIntentId, stripeSessionId]
    );

    return result.rowCount === 1;
}

// Same PostgreSQL transaction implementation as booking persistence.
export const withPaymentTransaction = withBookingTransaction;

export async function insertStripeWebhookEvent({
    eventId,
    eventType,
    paymentGroupId
}, database = pool) {
    const result = await database.query(
        `INSERT INTO stripe_webhook_events (event_id, event_type, payment_group_id)
         VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
        [eventId, eventType, paymentGroupId]
    );

    return result.rowCount === 1;
}

export async function markStripeWebhookProcessed(eventId, database = pool) {
    const result = await database.query(
        `UPDATE stripe_webhook_events SET processing_status = 'processed', processed_at = NOW(), last_error = NULL
         WHERE event_id = $1 AND processing_status <> 'processed' RETURNING event_id`, [eventId]
    );

    return result.rowCount === 1;
}

export async function queueBookingPaymentSync(paymentId, status, database = pool) {
    const result = await database.query(
        `INSERT INTO booking_payment_sync (payment_id, desired_status) VALUES ($1, $2)
         ON CONFLICT (payment_id) DO UPDATE SET desired_status = EXCLUDED.desired_status,
             synced_at = CASE WHEN booking_payment_sync.desired_status = EXCLUDED.desired_status
                 THEN booking_payment_sync.synced_at ELSE NULL END,
             last_error = CASE WHEN booking_payment_sync.desired_status = EXCLUDED.desired_status
                 THEN booking_payment_sync.last_error ELSE NULL END, updated_at = NOW()
         RETURNING payment_id`, [paymentId, status]
    );

    return result.rowCount === 1;
}

export async function markBookingPaymentSynced(paymentId, status, database = pool) {
    const result = await database.query(
        `UPDATE booking_payment_sync SET synced_at = COALESCE(synced_at, NOW()),
            last_error = NULL, updated_at = NOW()
         WHERE payment_id = $1 AND desired_status = $2 RETURNING payment_id`, [paymentId, status]
    );

    return result.rowCount === 1;
}

export async function markBookingPaymentSyncFailed(paymentId, status, error, database = pool) {
    const result = await database.query(
        `UPDATE booking_payment_sync SET attempts = attempts + 1, last_error = $3, updated_at = NOW()
         WHERE payment_id = $1 AND desired_status = $2 AND synced_at IS NULL RETURNING payment_id`,
        [paymentId, status, String(error).slice(0, 1000)]
    );

    return result.rowCount === 1;
}

export async function finalizeSyncedWebhookEvents(database = pool) {
    const result = await database.query(
        `UPDATE stripe_webhook_events e SET processing_status = 'processed', processed_at = NOW(), last_error = NULL
         FROM payment_checkout_groups g
         WHERE e.payment_group_id = g.id AND g.status IN ('paid', 'failed', 'expired')
           AND e.processing_status IN ('received', 'failed')
           AND EXISTS (SELECT 1 FROM payment_attempts a WHERE a.group_id = g.id)
           AND NOT EXISTS (
               SELECT 1 FROM payment_attempts a LEFT JOIN booking_payment_sync s ON s.payment_id = a.id
               WHERE a.group_id = g.id AND (s.synced_at IS NULL OR s.desired_status IS DISTINCT FROM g.status)
           ) RETURNING e.event_id`
    );

    return result.rowCount;
}

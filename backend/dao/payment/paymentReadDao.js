import { pool } from "../../db/pool.js";

// Read one group and its immutable allocation set in a single statement.
// A lateral/aggregate join would prevent FOR UPDATE, so use a correlated query.
const GROUP_COLUMNS = `g.*, COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
        'paymentId', a.id,
        'bookingId', a.booking_id,
        'checkoutAttemptId', a.checkout_attempt_id,
        'amountCents', a.amount_cents,
        'synchronized', COALESCE(s.desired_status = g.status AND s.synced_at IS NOT NULL, FALSE)
    ) ORDER BY a.booking_id)
    FROM payment_attempts a
    LEFT JOIN booking_payment_sync s ON s.payment_id = a.id
    WHERE a.group_id = g.id
), '[]'::jsonb) AS bookings`;

function mapPayment(row) {
    if (!row) {
        return null;
    }

    return {
        id: row.id,
        stripeSessionId: row.stripe_session_id,
        stripeCheckoutUrl: row.stripe_checkout_url,
        stripePaymentIntentId: row.stripe_payment_intent_id,
        amountCents: row.amount_cents,
        currency: row.currency,
        status: row.status,
        expiresAt: row.expires_at,
        stripeRequest: row.stripe_request,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at,
        bookings: row.bookings
    };
}

async function findGroup(predicate, value, database, lock = false) {
    const result = await database.query(
        `SELECT ${GROUP_COLUMNS} FROM payment_checkout_groups g
         WHERE ${predicate} ${lock ? "FOR UPDATE OF g" : ""}`,
        [value]
    );

    return mapPayment(result.rows[0]);
}

export function findPaymentById(id, database = pool) {
    return findGroup("g.id = $1", id, database);
}

export function findPaymentByIdForUpdate(id, database = pool) {
    return findGroup("g.id = $1", id, database, true);
}

export function findPaymentByCheckoutAttemptId(id, database = pool) {
    return findGroup(`EXISTS (SELECT 1 FROM payment_attempts a
        WHERE a.group_id = g.id AND a.checkout_attempt_id = $1)`, id, database);
}

export function findPaymentByStripeSessionId(id, database = pool) {
    return findGroup("g.stripe_session_id = $1", id, database);
}

export async function listPaymentsByBookingIds(bookingIds, database = pool) {
    const result = await database.query(
        `SELECT ${GROUP_COLUMNS} FROM payment_checkout_groups g
         WHERE EXISTS (SELECT 1 FROM payment_attempts a
             WHERE a.group_id = g.id AND a.booking_id = ANY($1::INTEGER[]))
         ORDER BY g.created_at DESC, g.id DESC`,
        [bookingIds]
    );

    return result.rows.map(mapPayment);
}

export async function findStripeWebhookEventByIdForUpdate(eventId, database = pool) {
    const result = await database.query(
        `SELECT event_id, event_type, payment_group_id, processing_status,
                received_at, processed_at, last_error
         FROM stripe_webhook_events WHERE event_id = $1 FOR UPDATE`, [eventId]
    );
    const row = result.rows[0];

    if (!row) {
        return null;
    }

    return {
        eventId: row.event_id,
        eventType: row.event_type,
        paymentGroupId: row.payment_group_id,
        processingStatus: row.processing_status,
        receivedAt: row.received_at,
        processedAt: row.processed_at,
        lastError: row.last_error
    };
}

export async function listDuePaymentAttempts(limit = 25, database = pool) {
    const result = await database.query(
        `SELECT ${GROUP_COLUMNS} FROM payment_checkout_groups g
         WHERE g.status IN ('creating', 'pending_payment') AND g.expires_at <= NOW()
         ORDER BY g.expires_at, g.id LIMIT $1`, [limit]
    );

    return result.rows.map(mapPayment);
}

const PENDING_SYNC = `SELECT s.payment_id, s.desired_status,
    a.booking_id, a.checkout_attempt_id
    FROM booking_payment_sync s JOIN payment_attempts a ON a.id = s.payment_id
    WHERE s.synced_at IS NULL AND s.desired_status = a.status`;

function mapSync(row) {
    if (!row) {
        return null;
    }

    return {
        paymentId: row.payment_id,
        bookingId: row.booking_id,
        checkoutAttemptId: row.checkout_attempt_id,
        status: row.desired_status
    };
}

export async function listPendingBookingPaymentSync(limit = 25, database = pool) {
    const result = await database.query(
        `${PENDING_SYNC} ORDER BY s.updated_at, s.payment_id LIMIT $1`, [limit]
    );

    return result.rows.map(mapSync);
}

export async function findPendingBookingPaymentSync(paymentId, database = pool) {
    const result = await database.query(`${PENDING_SYNC} AND s.payment_id = $1`, [paymentId]);

    return mapSync(result.rows[0]);
}

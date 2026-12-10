import { randomUUID } from "node:crypto";
import { pool } from "../../db/pool.js";
import { withBookingTransaction } from "../booking/bookingWriteDao.js";

// Use the migration's shared eligibility view for both issuance and access.
const CONFIRMED_GROUP = `EXISTS (
    SELECT 1 FROM confirmed_ticket_payment_groups c WHERE c.id = g.id
)`;

export async function initializeHistoricalTickets(database = pool) {
    return withBookingTransaction(async client => {
        // Serialize initialization across backend replicas. Rows already issued
        // are never changed, so startup is safe after a restart or redeployment.
        await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        await client.query("SELECT pg_advisory_xact_lock(735192019)");
        const { rows } = await client.query(
            `SELECT o.id FROM orders o JOIN order_statuses s ON s.id = o.status_id
             WHERE s.name = 'paid' AND o.ticket_validation_token IS NULL
             ORDER BY o.id FOR UPDATE OF o`
        );
        const newlyIssued = rows.map(row => row.id);
        for (const id of newlyIssued) {
            await client.query(
                "UPDATE orders SET ticket_validation_token = new_ticket_validation_token() WHERE id = $1",
                [id]
            );
        }
        await client.query(
            `INSERT INTO ticket_email_deliveries (payment_group_id, status)
             SELECT g.id, CASE WHEN EXISTS (
                 SELECT 1 FROM payment_attempts a JOIN orders o ON o.id = a.booking_id
                 JOIN screenings sc ON sc.id = o.screening_id
                 WHERE a.group_id = g.id AND o.id = ANY($1::INTEGER[])
                   AND sc.start_time > NOW()
             ) THEN 'pending' ELSE 'idle' END
             FROM payment_checkout_groups g WHERE ${CONFIRMED_GROUP}
             ON CONFLICT (payment_group_id) DO NOTHING`,
            [newlyIssued]
        );
        return newlyIssued.length;
    }, database);
}

// Recovery/issuance also covers successful reconciliation and missed webhook
// responses. No email depends on a browser visit or a particular Stripe event.
export async function queueNewConfirmedGroups(database = pool) {
    return withBookingTransaction(async client => {
        await client.query("SELECT pg_advisory_xact_lock(735192019)");
        const { rows } = await client.query(
            `SELECT g.id FROM payment_checkout_groups g
             WHERE ${CONFIRMED_GROUP} AND NOT EXISTS (
                 SELECT 1 FROM ticket_email_deliveries d WHERE d.payment_group_id = g.id
             ) ORDER BY g.id LIMIT 25`
        );
        for (const { id } of rows) {
            const bookings = await client.query(
                `SELECT o.id, o.ticket_validation_token, sc.start_time > NOW() AS upcoming FROM orders o
                 JOIN payment_attempts a ON a.booking_id = o.id
                 JOIN screenings sc ON sc.id = o.screening_id
                 WHERE a.group_id = $1 ORDER BY o.id FOR UPDATE OF o`, [id]
            );
            for (const booking of bookings.rows) {
                if (!booking.ticket_validation_token) {
                    await client.query(
                        "UPDATE orders SET ticket_validation_token = new_ticket_validation_token() WHERE id = $1",
                        [booking.id]
                    );
                }
            }
            await client.query(
                `INSERT INTO ticket_email_deliveries (payment_group_id, status)
                 VALUES ($1, $2) ON CONFLICT (payment_group_id) DO NOTHING`,
                [id, bookings.rows.some(booking => !booking.ticket_validation_token || booking.upcoming) ? "pending" : "idle"]
            );
        }
    }, database);
}

export async function findConfirmedGroup({ paymentGroupId, bookingId }, database = pool) {
    const result = await database.query(
        `SELECT g.id, g.amount_cents, g.currency,
                d.status AS delivery_status, d.attempts, d.revision, d.cycle,
                d.last_manual_request_at, d.sent_at, d.guest_email_override,
                d.recipient_email
         FROM payment_checkout_groups g
         LEFT JOIN ticket_email_deliveries d ON d.payment_group_id = g.id
         WHERE ${CONFIRMED_GROUP} AND (
             ($1::UUID IS NOT NULL AND g.id = $1) OR
             ($1::UUID IS NULL AND EXISTS (SELECT 1 FROM payment_attempts a
                 WHERE a.group_id = g.id AND a.booking_id = $2))
         )`, [paymentGroupId ?? null, bookingId ?? null]
    );
    return result.rows[0] ?? null;
}

export async function readGroupBookings(groupId, database = pool) {
    const { rows } = await database.query(
        `SELECT o.id AS "bookingId", o.screening_id AS "screeningId",
                o.user_id AS "userId", o.guest_email AS "guestEmail",
                o.guest_access_token_hash AS "guestAccessTokenHash",
                o.ticket_validation_token AS "validationToken",
                u.email AS "accountEmail", u.email_verified AS "emailVerified",
                m.title AS movie, t.name AS theatre, t.city, t.timezone,
                r.name AS room, sc.start_time AS "screeningTime",
                o.amount_cents AS "amountCents", o.currency,
                COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'row', seat.seat_row, 'number', seat.seat_number,
                    'type', seat.ticket_type, 'discount', seat.discount_type,
                    'priceCents', ROUND(seat.price * 100)::INTEGER
                ) ORDER BY seat.seat_row, seat.seat_number)
                FROM reservations seat WHERE seat.order_id = o.id
                    AND seat.released_at IS NULL), '[]'::jsonb) AS tickets
         FROM payment_attempts a JOIN orders o ON o.id = a.booking_id
         JOIN screenings sc ON sc.id = o.screening_id
         JOIN movies m ON m.id = sc.movie_id JOIN rooms r ON r.id = sc.room_id
         JOIN theatres t ON t.id = r.theatre_id LEFT JOIN users u ON u.id = o.user_id
         WHERE a.group_id = $1 ORDER BY o.id`, [groupId]
    );
    return rows;
}

export async function lockDelivery(groupId, database) {
    const { rows } = await database.query(
        "SELECT * FROM ticket_email_deliveries WHERE payment_group_id = $1 FOR UPDATE", [groupId]
    );
    return rows[0] ?? null;
}

export async function requestDelivery(groupId, guestEmail, database) {
    const { rows } = await database.query(
        `UPDATE ticket_email_deliveries SET cycle = cycle + 1, status = 'pending',
             attempts = 0, next_attempt_at = NOW(), sent_at = NULL, last_error = NULL,
             recipient_email = NULL, last_manual_request_at = NOW(),
             guest_email_override = COALESCE($2, guest_email_override)
         WHERE payment_group_id = $1 RETURNING *`, [groupId, guestEmail ?? null]
    );
    return rows[0];
}

export async function claimDueDelivery(database = pool) {
    await database.query(
        `UPDATE ticket_email_deliveries SET status = 'failed', claim_id = NULL,
             lease_until = NULL, last_error = 'Delivery worker stopped during final attempt.'
         WHERE status = 'sending' AND attempts = 5 AND lease_until <= NOW()`
    );
    const { rows } = await database.query(
        `WITH due AS (
             SELECT payment_group_id FROM ticket_email_deliveries
             WHERE status IN ('pending', 'sending') AND attempts < 5 AND next_attempt_at <= NOW()
               AND (claim_id IS NULL OR lease_until <= NOW())
               AND EXISTS (SELECT 1 FROM confirmed_ticket_payment_groups g
                   WHERE g.id = ticket_email_deliveries.payment_group_id)
             ORDER BY next_attempt_at, payment_group_id LIMIT 1 FOR UPDATE SKIP LOCKED
         ) UPDATE ticket_email_deliveries d SET status = 'sending',
             claim_id = $1, lease_until = NOW() + INTERVAL '2 minutes',
             last_attempt_at = NOW(), attempts = LEAST(attempts + 1, 5)
         FROM due WHERE d.payment_group_id = due.payment_group_id RETURNING d.*`, [randomUUID()]
    );
    return rows[0] ?? null;
}

export async function isCurrentClaim(job, database = pool) {
    const { rowCount } = await database.query(
        `UPDATE ticket_email_deliveries SET lease_until = NOW() + INTERVAL '2 minutes'
         WHERE payment_group_id = $1 AND claim_id = $2
         AND cycle = $3 AND revision = $4 AND lease_until > NOW()`,
        [job.payment_group_id, job.claim_id, job.cycle, job.revision]
    );
    return rowCount === 1;
}

export async function finishDelivery(job, { success, retry, delay, error, recipient }, database = pool) {
    await database.query(
        `UPDATE ticket_email_deliveries SET
             status = CASE WHEN cycle <> $3 OR revision <> $4 THEN status
                 WHEN $5 THEN 'sent' WHEN $6 THEN 'pending' ELSE 'failed' END,
             next_attempt_at = CASE WHEN cycle = $3 AND revision = $4 AND $6
                 THEN NOW() + $7::INTEGER * INTERVAL '1 second' ELSE next_attempt_at END,
             sent_at = CASE WHEN cycle = $3 AND revision = $4 AND $5 THEN NOW() ELSE sent_at END,
             last_error = CASE WHEN cycle = $3 AND revision = $4 THEN $8 ELSE last_error END,
             recipient_email = CASE WHEN cycle = $3 AND revision = $4 THEN $9 ELSE recipient_email END,
             claim_id = NULL, lease_until = NULL
         WHERE payment_group_id = $1 AND claim_id = $2`,
        [job.payment_group_id, job.claim_id, job.cycle, job.revision, success, retry,
            delay ?? 0, error ?? null, recipient ?? null]
    );
}

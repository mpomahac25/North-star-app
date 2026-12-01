import { randomUUID } from "node:crypto";
import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

const schemas = ["ci_fresh", "ci_upgrade"];

describe.each(schemas)(
    "V011 wheelchair spaces in %s",
    schema => {
        let client;

        beforeAll(async () => {
            client = new pg.Client({
                connectionString: databaseUrl,
                connectionTimeoutMillis: 5000
            });

            await client.connect();
        });

        afterAll(async () => {
            if (client) {
                await client.end();
            }
        });

        beforeEach(async () => {
            await client.query("BEGIN");
        });

        afterEach(async () => {
            await client.query("ROLLBACK");
        });

        async function createReservationContext() {
            const movie = await client.query(
                `INSERT INTO ${schema}.movies
                    (title, duration_minutes)
                 VALUES ($1, 120)
                 RETURNING id`,
                [`Wheelchair test ${randomUUID()}`]
            );

            const theatre = await client.query(
                `INSERT INTO ${schema}.theatres
                    (name, city, address)
                 VALUES ($1, 'Oulu', 'Test address')
                 RETURNING id`,
                [`Theatre ${randomUUID()}`]
            );

            const room = await client.query(
                `INSERT INTO ${schema}.rooms
                    (theatre_id, name, capacity)
                 VALUES ($1, 'Room A', 100)
                 RETURNING id`,
                [theatre.rows[0].id]
            );

            const screening = await client.query(
                `INSERT INTO ${schema}.screenings (
                    movie_id,
                    room_id,
                    start_time,
                    end_time,
                    ticket_price
                )
                VALUES (
                    $1,
                    $2,
                    NOW() + INTERVAL '7 days',
                    NOW() + INTERVAL '7 days 2 hours',
                    12.50
                )
                RETURNING id`,
                [movie.rows[0].id, room.rows[0].id]
            );

            const order = await client.query(
                `INSERT INTO ${schema}.orders (
                    screening_id,
                    guest_email,
                    status_id,
                    amount_cents
                )
                VALUES (
                    $1,
                    $2,
                    (
                        SELECT id
                        FROM ${schema}.order_statuses
                        WHERE name = 'held'
                    ),
                    1250
                )
                RETURNING id`,
                [
                    screening.rows[0].id,
                    `${randomUUID()}@example.test`
                ]
            );

            return {
                screeningId: screening.rows[0].id,
                orderId: order.rows[0].id
            };
        }

        function insertSeat(context, row, number) {
            return client.query(
                `INSERT INTO ${schema}.reservations (
                    order_id,
                    screening_id,
                    seat_row,
                    seat_number,
                    status_id,
                    price
                )
                VALUES (
                    $1,
                    $2,
                    $3,
                    $4,
                    (
                        SELECT id
                        FROM ${schema}.reservation_statuses
                        WHERE name = 'held'
                    ),
                    12.50
                )
                RETURNING id`,
                [
                    context.orderId,
                    context.screeningId,
                    row,
                    number
                ]
            );
        }

        test("allows wheelchair spaces W1 and W10", async () => {
            const context = await createReservationContext();

            const first = await insertSeat(
                context,
                0,
                1
            );

            const last = await insertSeat(
                context,
                0,
                10
            );

            expect(first.rowCount).toBe(1);
            expect(last.rowCount).toBe(1);
        });

        test("rejects wheelchair space W11", async () => {
            const context = await createReservationContext();

            await expect(
                insertSeat(context, 0, 11)
            ).rejects.toMatchObject({
                code: "23514"
            });
        });

        test("rejects negative row numbers", async () => {
            const context = await createReservationContext();

            await expect(
                insertSeat(context, -1, 1)
            ).rejects.toMatchObject({
                code: "23514"
            });
        });

        test("still permits ordinary seats", async () => {
            const context = await createReservationContext();

            const result = await insertSeat(
                context,
                3,
                5
            );

            expect(result.rowCount).toBe(1);
        });
    }
);
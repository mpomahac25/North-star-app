import { getBookingActions, getSeatOptions, buildSeatChange } from "../../src/utils/profileBookings.js";
import { prepareExistingReservation } from "../../src/utils/bookingCheckout.js";

const NOW = Date.parse("2030-01-01T10:00:00Z");
const user = { id: 12, email: "customer@example.test" };
const ticket = { reservationId: 90, row: 1, number: 2, ticketType: "adult", priceCents: 1300, releasedAt: null };

function booking(overrides = {}) {
    return {
        bookingId: 101,
        screeningId: 10,
        screeningStartTime: new Date(NOW + 4 * 3600000).toISOString(),
        holdExpiresAt: new Date(NOW + 600000).toISOString(),
        status: "reserved",
        movieTitle: "Example movie",
        theatreName: "Rio",
        roomName: "Room 1",
        amountCents: 1300,
        currency: "eur",
        tickets: [ticket],
        ...overrides,
    };
}

test("unpaid reservations are payable, editable and cancellable before the cutoff", () => {
    expect(getBookingActions(booking(), NOW)).toMatchObject({
        active: true,
        paymentUrl: "/checkout?bookingId=101",
        canChangeSeats: true,
        canCancel: true,
    });
    const expired = booking({ screeningStartTime: new Date(NOW + 2 * 3600000).toISOString() });
    expect(getBookingActions(expired, NOW)).toMatchObject({ active: false, paymentUrl: null, canCancel: false, canChangeSeats: false });
});

test("paid bookings permit future seat changes but never cancellation or payment", () => {
    expect(getBookingActions(booking({ status: "paid" }), NOW)).toMatchObject({
        active: true, paymentUrl: null, canCancel: false, canChangeSeats: true,
    });
    expect(getBookingActions(booking({ status: "paid", screeningStartTime: new Date(NOW).toISOString() }), NOW)).toMatchObject({
        active: false, canChangeSeats: false,
    });
});

test("pending payment with no recoverable session stays pending after its deadline", () => {
    const pending = booking({ status: "pending_payment", paymentExpiresAt: new Date(NOW - 1).toISOString() });
    expect(getBookingActions(pending, NOW)).toMatchObject({ active: true, paymentUrl: null, canCancel: false, canChangeSeats: false });
});

test("a prepared checkout prevents changing the bookings it references", () => {
    expect(getBookingActions(booking(), NOW, { bookings: [{ bookingId: 101 }] })).toMatchObject({
        paymentLabel: "Resume checkout", canCancel: false, canChangeSeats: false,
    });
});

test("seat options include owned seats but never another customer's or the owner's seats", () => {
    const availability = {
        occupiedSeats: [{ row: 1, number: 2 }, { row: 1, number: 3 }],
        reservedSeats: [{ row: 1, number: 1 }],
        seatRows: [{ displaySeats: [1, 2, 3, 4].map((number) => ({ row: 1, number, status: number === 1 ? "owner" : "available" })) }],
        wheelchairSpaces: [{ row: 0, number: 1, status: "available" }],
    };
    const options = getSeatOptions(availability, [ticket]);
    expect(options.map((seat) => `${seat.row}:${seat.number}`)).toEqual(["1:2", "1:4", "0:1"]);
    expect(buildSeatChange([ticket], ["1:4"], options)).toEqual([{ reservationId: 90, row: 1, number: 4 }]);
    expect(buildSeatChange([ticket], ["1:3"], options)).toBeNull();
    expect(buildSeatChange([ticket, { ...ticket, reservationId: 91 }], ["1:4", "1:4"], options)).toBeNull();
});

test("resuming a pending payment restores every booking in the existing group", () => {
    const paymentGroup = {
        paymentGroupId: "550e8400-e29b-41d4-a716-446655440000",
        stripeSessionId: "cs_test_existing_group",
        bookingIds: [101, 102],
        paymentExpiresAt: new Date(Date.now() + 600000).toISOString(),
        status: "pending_payment",
    };
    const first = booking({ status: "pending_payment", paymentGroup });
    const second = booking({ bookingId: 102, screeningId: 11, status: "pending_payment", paymentGroup });
    const prepared = prepareExistingReservation(first, user, [second, first]);
    expect(prepared.bookings.map((item) => item.bookingId)).toEqual([101, 102]);
    expect(prepared.amountCents).toBe(2600);
    expect(prepared.paymentStarted).toBe(true);
    expect(prepared.payment).toEqual({
        paymentGroupId: paymentGroup.paymentGroupId,
        stripeSessionId: paymentGroup.stripeSessionId,
        paymentExpiresAt: paymentGroup.paymentExpiresAt,
    });
    expect(() => prepareExistingReservation(first, user, [first])).toThrow("Not all bookings");
    expect(getBookingActions(first, Date.now(), null, [first, second]).paymentLabel).toBe("Resume checkout");
});

test("a completed payment awaiting booking synchronization links to the existing result", () => {
    const pending = booking({ status: "pending_payment", paymentGroup: {
        status: "paid", stripeSessionId: "cs_test_history", bookingIds: [101],
    } });
    expect(getBookingActions(pending, NOW)).toMatchObject({
        paymentUrl: "/checkout/success?session_id=cs_test_history",
        paymentLabel: "Check payment",
        canCancel: false,
        canChangeSeats: false,
    });
});


test("recovers a creating group without inventing a Stripe session", () => {
    const paymentGroup = {
        paymentGroupId: "550e8400-e29b-41d4-a716-446655440000",
        stripeSessionId: null,
        bookingIds: [101],
        paymentExpiresAt: new Date(Date.now() + 600000).toISOString(),
        status: "creating",
    };
    const pending = booking({ status: "pending_payment", paymentGroup });

    const prepared = prepareExistingReservation(pending, user);

    expect(prepared.paymentStarted).toBe(true);
    expect(prepared.payment).toBeUndefined();
});

test("rejects inconsistent session identities when recovering a group", () => {
    const paymentGroup = {
        paymentGroupId: "550e8400-e29b-41d4-a716-446655440000",
        stripeSessionId: "cs_test_original",
        bookingIds: [101, 102],
        paymentExpiresAt: new Date(Date.now() + 600000).toISOString(),
        status: "pending_payment",
    };
    const first = booking({ status: "pending_payment", paymentGroup });
    const second = booking({
        bookingId: 102,
        status: "pending_payment",
        paymentGroup: {
            ...paymentGroup,
            stripeSessionId: "cs_test_different",
        },
    });

    expect(() => prepareExistingReservation(first, user, [first, second]))
        .toThrow("Not all bookings");
});

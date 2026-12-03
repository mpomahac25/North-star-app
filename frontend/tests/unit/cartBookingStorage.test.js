import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import {
    finalizePreparedPayment,
    getCartSelectionKey,
    isPaymentConfirmed,
    loadPreparedCart,
    paymentBookingReferences,
    savePreparedCart,
    validatePaymentResponse,
} from "../../src/utils/cartBookingStorage.js";
import { prepareExistingReservation } from "../../src/utils/bookingCheckout.js";
import { loadCartItems, saveCartItems } from "../../src/utils/cartStorage.js";

const seat = { row: 3, number: 25, ticketType: "adult" };
const secondSeat = { row: 0, number: 1, ticketType: "child" };
const token = "A".repeat(43);
const groupId = "550e8400-e29b-41d4-a716-446655440000";
const sessionId = "cs_test_cart_checkout";

function fixture() {
    const items = [
        {
            id: "screening-10",
            screeningId: "10",
            movieId: "1",
            movieTitle: "First movie",
            seats: [seat],
            priceCents: 1300,
        },
        {
            id: "screening-20",
            screeningId: "20",
            movieId: "2",
            movieTitle: "Second movie",
            seats: [secondSeat],
            priceCents: 650,
        },
    ];
    const bookings = items.map((item, index) => ({
        bookingId: index + 100,
        screeningId: Number(item.screeningId),
        bookingAccessToken: token,
        amountCents: item.priceCents,
        currency: "eur",
        tickets: item.seats.map((ticket) => ({
            ...ticket,
            priceCents: item.priceCents,
        })),
    }));
    const payment = {
        paymentGroupId: groupId,
        stripeSessionId: sessionId,
        bookings: bookings.map(({ bookingId, amountCents }) => ({
            bookingId,
            amountCents,
        })),
        amountCents: 1950,
        currency: "eur",
        status: "pending_payment",
        checkoutUrl: `https://checkout.stripe.com/c/pay/${sessionId}`,
        paymentExpiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    const prepared = {
        origin: "cart",
        customerKey: "guest",
        items,
        bookings,
        selectionKey: getCartSelectionKey(items),
        amountCents: 1950,
        currency: "eur",
        holdExpiresAt: new Date(Date.now() - 60000).toISOString(),
        paymentStarted: true,
        payment,
    };

    return { items, bookings, payment, prepared };
}

beforeEach(() => {
    const values = new Map();

    globalThis.window = {
        sessionStorage: {
            getItem: (key) => values.get(key) ?? null,
            setItem: (key, value) => values.set(key, String(value)),
            removeItem: (key) => values.delete(key),
        },
        dispatchEvent: () => true,
    };
});

afterEach(() => {
    delete globalThis.window;
});

describe("Prepared checkout and payment state", () => {
    test("keeps a started payment after the original seat hold expires", () => {
        const { prepared } = fixture();

        expect(savePreparedCart(prepared)).toBe(true);
        expect(loadPreparedCart()).toEqual(prepared);
    });

    test("does not reuse an expired hold that never entered payment", () => {
        const { prepared } = fixture();
        const expired = { ...prepared, paymentStarted: false, payment: null };

        savePreparedCart(expired);

        expect(loadPreparedCart()).toBeNull();
    });

    test("retains references when a payment request response was lost", () => {
        const { prepared, bookings } = fixture();
        const interrupted = { ...prepared, payment: null };

        savePreparedCart(interrupted);

        expect(paymentBookingReferences(loadPreparedCart().bookings)).toEqual(
            bookings.map(({ bookingId }) => ({
                bookingId,
                bookingAccessToken: token,
            })),
        );
    });

    test("verifies the entire payment, regardless of booking order", () => {
        const { payment, prepared } = fixture();
        const reversed = { ...payment, bookings: [...payment.bookings].reverse() };

        expect(validatePaymentResponse(reversed, { prepared, checkout: true }))
            .toEqual(reversed);
        expect(() => validatePaymentResponse({
            ...payment,
            bookings: [{ bookingId: 999, amountCents: 1950 }],
        }, { prepared, checkout: true })).toThrow();
    });

    test.each([
        "http://checkout.stripe.com/payment",
        "https://checkout.stripe.com.example.test/payment",
        "https://checkout.stripe.com@example.test/payment",
    ])("rejects unsafe Checkout redirects: %s", (checkoutUrl) => {
        const { payment, prepared } = fixture();

        expect(() => validatePaymentResponse({
            ...payment,
            checkoutUrl,
        }, { prepared, checkout: true })).toThrow();
    });

    test("does not clear the checkout until every booking is confirmed", () => {
        const { items, prepared, payment } = fixture();
        const pending = { ...payment, status: "paid", bookingConfirmed: false };

        saveCartItems(items);
        savePreparedCart(prepared);

        expect(isPaymentConfirmed(pending)).toBe(false);
        expect(finalizePreparedPayment(pending)).toBe(true);
        expect(loadPreparedCart()).not.toBeNull();
        expect(loadCartItems().items).toHaveLength(2);
    });

    test("removes only purchased selections and keeps changed cart entries", () => {
        const { items, prepared, payment } = fixture();
        const changed = {
            ...items[1],
            seats: [{ ...secondSeat, number: 2 }],
        };

        saveCartItems([items[0], changed]);
        savePreparedCart(prepared);

        expect(finalizePreparedPayment({
            ...payment,
            status: "paid",
            bookingConfirmed: true,
        })).toBe(true);
        expect(loadPreparedCart()).toBeNull();
        expect(loadCartItems().items.map((item) => item.seats)).toEqual([changed.seats]);
    });

    test("an unrelated successful payment cannot remove this checkout", () => {
        const { items, prepared, payment } = fixture();

        saveCartItems(items);
        savePreparedCart(prepared);

        finalizePreparedPayment({
            ...payment,
            stripeSessionId: "cs_test_another",
            status: "paid",
            bookingConfirmed: true,
        });

        expect(loadPreparedCart()).toEqual(prepared);
        expect(loadCartItems().items).toHaveLength(2);
    });

    test("keeps cart selections when the payment fails or expires", () => {
        const { items, prepared, payment } = fixture();

        saveCartItems(items);
        savePreparedCart(prepared);

        expect(finalizePreparedPayment({
            ...payment,
            status: "expired",
            bookingConfirmed: false,
        })).toBe(true);
        expect(loadPreparedCart()).toBeNull();
        expect(loadCartItems().items).toHaveLength(2);
    });

    test("paying an existing reservation never removes an unrelated cart", () => {
        const { items, bookings, payment } = fixture();
        const reservation = prepareExistingReservation({
            ...bookings[0],
            status: "reserved",
            screeningStartTime: new Date(Date.now() + 86400000).toISOString(),
            movieTitle: "First movie",
        }, { id: 12, email: "customer@example.test" });
        const singlePayment = {
            ...payment,
            bookings: [payment.bookings[0]],
            amountCents: bookings[0].amountCents,
        };

        saveCartItems(items);
        savePreparedCart({ ...reservation, payment: singlePayment });

        expect(finalizePreparedPayment({
            ...singlePayment,
            status: "paid",
            bookingConfirmed: true,
        })).toBe(true);
        expect(loadPreparedCart()).toBeNull();
        expect(loadCartItems().items).toHaveLength(2);
    });
});

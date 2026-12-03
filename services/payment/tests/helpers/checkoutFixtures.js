export const NOW = Date.parse("2026-11-26T10:00:00Z");
export const GROUP_ID = "8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50";
export const BOOKINGS = [
    {
        bookingId: 123,
        checkoutAttemptId: "b37ed126-fd9a-430c-b9e1-0c82fc3a976e",
        amountCents: 1250,
        paymentId: "f437a2c6-53f8-41d7-b823-5de82cbd5280"
    },
    {
        bookingId: 124,
        checkoutAttemptId: "b0f7ae17-c7ee-4e34-b5a5-29e1e7c0c709",
        amountCents: 650,
        paymentId: "b1642949-88bf-4603-ad87-1e0e46927e80"
    }
];
export const DETAILS = {
    action: "start",
    proposedPaymentGroupId: GROUP_ID,
    bookings: BOOKINGS.map(({ paymentId, ...booking }) => booking),
    email: "guest@example.com",
    amountCents: 1900,
    currency: "eur",
    paymentExpiresAt: new Date(NOW + 600000).toISOString()
};
export const URLS = {
    successUrl: "http://localhost:3000/payment/success?session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "http://localhost:3000/payment/cancel"
};
export const SESSION = {
    paymentGroupId: GROUP_ID,
    stripeSessionId: "cs_test_example",
    checkoutUrl: "https://checkout.stripe.com/example"
};

export function group(overrides = {}) {
    return {
        id: GROUP_ID,
        bookings: BOOKINGS.map(booking => ({ ...booking, synchronized: false })),
        amountCents: DETAILS.amountCents,
        currency: "eur",
        status: "creating",
        stripeSessionId: null,
        stripeCheckoutUrl: null,
        stripePaymentIntentId: null,
        expiresAt: DETAILS.paymentExpiresAt,
        createdAt: new Date(NOW).toISOString(),
        ...overrides
    };
}

export function evidence(overrides = {}) {
    return {
        paymentGroupId: GROUP_ID,
        stripeSessionId: SESSION.stripeSessionId,
        paymentStatus: "paid",
        stripePaymentIntentId: "pi_test_example",
        amountCents: DETAILS.amountCents,
        currency: "eur",
        sessionStatus: "complete",
        ...overrides
    };
}

export function event(overrides = {}) {
    return {
        ...evidence(),
        eventId: "evt_test_example",
        eventType: "checkout.session.completed",
        ignored: false,
        ...overrides
    };
}

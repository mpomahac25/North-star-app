import { jest } from '@jest/globals';

// Mock the complete ESM exports imported by paymentService.js and its
// paymentPersistenceService.js dependency. Tests still configure only the
// DAO functions exercised by these Checkout/payment-attempt paths.
const readDao = {
    listPaymentsByBookingId: jest.fn(),
    findPaymentById: jest.fn(),
    listPendingBookingPaymentSync: jest.fn(),
    findPaymentByStripeSessionId: jest.fn(),
    findPaymentByStripeSessionIdForUpdate: jest.fn(),
    findStripeWebhookEventByIdForUpdate: jest.fn(),
    findPaymentByIdForUpdate: jest.fn()
};
const writeDao = {
    createPaymentAttempt: jest.fn(),
    storeCheckoutSession: jest.fn(),
    withPaymentTransaction: jest.fn(),
    insertStripeWebhookEvent: jest.fn(),
    updatePaymentStatus: jest.fn(),
    markStripeWebhookProcessed: jest.fn(),
    queueBookingPaymentSync: jest.fn(),
    markStripeWebhookFailed: jest.fn(),
    markBookingPaymentSynced: jest.fn(),
    markBookingPaymentSyncFailed: jest.fn()
};
jest.unstable_mockModule('../../dao/payment/paymentReadDao.js', () => readDao);
jest.unstable_mockModule('../../dao/payment/paymentWriteDao.js', () => writeDao);

const { createCheckoutSessionForBooking } = await import('../../services/paymentService.js');
const { PaymentWorkflowClientError } = await import('../../services/paymentClient.js');

const PAYMENT_ID = '8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50';
const DETAILS = {
    bookingId: 123,
    checkoutAttemptId: 'b37ed126-fd9a-430c-b9e1-0c82fc3a976e',
    email: 'guest@example.com',
    amountCents: 2500,
    currency: 'eur',
    paymentExpiresAt: '2026-11-26T10:10:00.000Z'
};
const SESSION = {
    valid: true,
    bookingId: 123,
    paymentId: PAYMENT_ID,
    checkoutAttemptId: DETAILS.checkoutAttemptId,
    stripeSessionId: 'cs_test_example',
    checkoutUrl: 'https://checkout.stripe.com/example',
    status: 'pending_payment',
    paymentExpiresAt: DETAILS.paymentExpiresAt,
    reused: false
};

function payment(status = 'creating', overrides = {}) {
    return {
        id: PAYMENT_ID,
        bookingId: 123,
        checkoutAttemptId: DETAILS.checkoutAttemptId,
        amountCents: 2500,
        currency: 'eur',
        expiresAt: new Date(DETAILS.paymentExpiresAt),
        status,
        ...overrides
    };
}

function setup(overrides = {}) {
    return {
        prepare: jest.fn(async () => DETAILS),
        findBooking: jest.fn(async () => ({ id: 123, userId: 12, status: 'held', holdExpiresAt: new Date('2026-11-26T10:15:00Z') })),
        customer: { id: 12 },
        validateAccess: jest.fn(async () => ({ valid: true })),
        validateCheckout: jest.fn(async () => ({ valid: true })),
        plan: jest.fn(async () => ({ valid: true, action: 'create' })),
        execute: jest.fn(async () => SESSION),
        ...overrides
    };
}

describe('Backend Checkout coordination', () => {
    beforeEach(() => {
        readDao.listPaymentsByBookingId.mockReset().mockResolvedValue([]);
        readDao.findPaymentById.mockReset().mockResolvedValue(payment());
        writeDao.createPaymentAttempt.mockReset().mockResolvedValue(PAYMENT_ID);
        writeDao.storeCheckoutSession.mockReset().mockResolvedValue(true);
    });

    test('forwards authoritative payment data and persists the resulting Stripe Session', async () => {
        const options = setup();
        const result = await createCheckoutSessionForBooking(123, options);
        expect(result).toEqual({
            bookingId: 123, paymentId: PAYMENT_ID,
            stripeSessionId: SESSION.stripeSessionId,
            checkoutUrl: SESSION.checkoutUrl,
            status: 'pending_payment', paymentExpiresAt: DETAILS.paymentExpiresAt,
            reused: false
        });
        expect(options.execute).toHaveBeenCalledWith(DETAILS, payment(), expect.anything());
        expect(writeDao.storeCheckoutSession).toHaveBeenCalledWith(PAYMENT_ID, SESSION.stripeSessionId, SESSION.checkoutUrl);
    });

    test('returns a reused session without writing', async () => {
        readDao.findPaymentById.mockResolvedValue(payment('pending_payment', {
            stripeSessionId: SESSION.stripeSessionId,
            stripeCheckoutUrl: SESSION.checkoutUrl
        }));
        const options = setup({
            plan: jest.fn(async () => ({ valid: true, action: 'reuse', paymentId: PAYMENT_ID, status: 'pending_payment' })),
            execute: jest.fn(async () => ({ ...SESSION, reused: true }))
        });
        const result = await createCheckoutSessionForBooking(123, options);
        expect(result.reused).toBe(true);
        expect(writeDao.storeCheckoutSession).not.toHaveBeenCalled();
    });

    test('passes through Stripe errors from the payment service', async () => {
        const options = setup({
            execute: jest.fn(async () => {
                throw new PaymentWorkflowClientError(502, 'STRIPE_CHECKOUT_FAILED', 'Stripe failed');
            })
        });
        await expect(createCheckoutSessionForBooking(123, options)).rejects.toMatchObject({
            status: 502, code: 'STRIPE_CHECKOUT_FAILED'
        });
        expect(writeDao.storeCheckoutSession).not.toHaveBeenCalled();
    });

    test('rejects unexpected microservice session metadata', async () => {
        const options = setup({ execute: jest.fn(async () => ({ ...SESSION, paymentId: 'another-payment' })) });
        await expect(createCheckoutSessionForBooking(123, options)).rejects.toMatchObject({
            status: 502, code: 'INVALID_PAYMENT_SERVICE_RESPONSE'
        });
        expect(writeDao.storeCheckoutSession).not.toHaveBeenCalled();
    });

    test('accepts a concurrent write of exactly the same session', async () => {
        writeDao.storeCheckoutSession.mockResolvedValue(false);
        readDao.findPaymentById
            .mockResolvedValueOnce(payment())
            .mockResolvedValueOnce(payment('pending_payment', {
                stripeSessionId: SESSION.stripeSessionId,
                stripeCheckoutUrl: SESSION.checkoutUrl
            }));
        const result = await createCheckoutSessionForBooking(123, setup());
        expect(result.reused).toBe(true);
    });

    test('rejects a concurrent write containing a different Stripe Session', async () => {
        writeDao.storeCheckoutSession.mockResolvedValue(false);
        readDao.findPaymentById
            .mockResolvedValueOnce(payment())
            .mockResolvedValueOnce(payment('pending_payment', {
                stripeSessionId: 'cs_test_other',
                stripeCheckoutUrl: 'https://checkout.stripe.com/other'
            }));
        await expect(createCheckoutSessionForBooking(123, setup())).rejects.toMatchObject({
            status: 409, code: 'PAYMENT_STATE_CHANGED'
        });
    });
});

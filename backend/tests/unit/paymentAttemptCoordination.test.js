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

const { preparePaymentAttempt } = await import('../../services/paymentService.js');
const { PaymentWorkflowClientError } = await import('../../services/paymentClient.js');

const DETAILS = {
    bookingId: 123,
    checkoutAttemptId: 'b37ed126-fd9a-430c-b9e1-0c82fc3a976e',
    email: 'guest@example.com',
    amountCents: 2500,
    currency: 'eur',
    paymentExpiresAt: '2026-11-26T12:10:00.000Z'
};
const PAYMENT_ID = '8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50';

function setup(overrides = {}) {
    return {
        prepare: jest.fn(async () => DETAILS),
        findBooking: jest.fn(async () => ({ id: 123, userId: 12, status: 'held', holdExpiresAt: new Date('2026-11-26T12:15:00Z') })),
        customer: { id: 12 },
        validateAccess: jest.fn(async () => ({ valid: true })),
        validateCheckout: jest.fn(async () => ({ valid: true })),
        plan: jest.fn(async () => ({ valid: true, action: 'create' })),
        ...overrides
    };
}

describe('Backend payment persistence coordination', () => {
    beforeEach(() => {
        readDao.listPaymentsByBookingId.mockReset().mockResolvedValue([]);
        writeDao.createPaymentAttempt.mockReset().mockResolvedValue(PAYMENT_ID);
    });

    test('asks the payment service for a decision, then persists a new attempt', async () => {
        const options = setup();
        expect(await preparePaymentAttempt(123, options)).toMatchObject({
            ...DETAILS, paymentId: PAYMENT_ID, status: 'creating', reused: false
        });
        expect(options.plan).toHaveBeenCalledWith(DETAILS, [], expect.objectContaining({ paymentUrl: expect.any(String) }));
        expect(writeDao.createPaymentAttempt).toHaveBeenCalledWith({
            bookingId: 123,
            checkoutAttemptId: DETAILS.checkoutAttemptId,
            amountCents: 2500,
            currency: 'eur',
            expiresAt: DETAILS.paymentExpiresAt
        });
    });

    test('reuses the payment indicated by the payment service without creating another', async () => {
        const previous = { id: PAYMENT_ID, status: 'pending_payment' };
        readDao.listPaymentsByBookingId.mockResolvedValue([previous]);
        const options = setup({
            plan: jest.fn(async () => ({ valid: true, action: 'reuse', paymentId: PAYMENT_ID, status: 'pending_payment' }))
        });
        expect(await preparePaymentAttempt(123, options)).toMatchObject({ paymentId: PAYMENT_ID, reused: true });
        expect(options.plan).toHaveBeenCalledWith(DETAILS, [previous], expect.anything());
        expect(writeDao.createPaymentAttempt).not.toHaveBeenCalled();
    });

    test('preserves payment decisions returned by the microservice', async () => {
        const options = setup({
            plan: jest.fn(async () => {
                throw new PaymentWorkflowClientError(409, 'BOOKING_ALREADY_PAID', 'Already paid');
            })
        });
        await expect(preparePaymentAttempt(123, options)).rejects.toMatchObject({
            status: 409, code: 'BOOKING_ALREADY_PAID'
        });
        expect(writeDao.createPaymentAttempt).not.toHaveBeenCalled();
    });

    test('rejects a database write declined by the booking state constraint', async () => {
        writeDao.createPaymentAttempt.mockResolvedValue(null);
        await expect(preparePaymentAttempt(123, setup())).rejects.toMatchObject({
            status: 409, code: 'BOOKING_NOT_PAYABLE'
        });
    });

    test('rechecks payment rules on a concurrent database insert', async () => {
        writeDao.createPaymentAttempt.mockRejectedValue(Object.assign(new Error('duplicate'), { code: '23505' }));
        readDao.listPaymentsByBookingId.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: PAYMENT_ID }]);
        const options = setup({
            plan: jest.fn()
                .mockResolvedValueOnce({ valid: true, action: 'create' })
                .mockResolvedValueOnce({ valid: true, action: 'reuse', paymentId: PAYMENT_ID, status: 'creating' })
        });
        expect(await preparePaymentAttempt(123, options)).toMatchObject({ paymentId: PAYMENT_ID, reused: true });
        expect(options.plan).toHaveBeenCalledTimes(2);
    });

    test('rejects conflicting concurrent attempts', async () => {
        writeDao.createPaymentAttempt.mockRejectedValue(Object.assign(new Error('duplicate'), { code: '23505' }));
        const options = setup();
        await expect(preparePaymentAttempt(123, options)).rejects.toMatchObject({
            status: 409, code: 'PAYMENT_CONFLICT'
        });
    });

    test('propagates unexpected database failures', async () => {
        writeDao.createPaymentAttempt.mockRejectedValue(new Error('Database unavailable'));
        await expect(preparePaymentAttempt(123, setup())).rejects.toThrow('Database unavailable');
    });
});

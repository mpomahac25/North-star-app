import { jest } from '@jest/globals';
import {
    planPaymentAttemptRequest,
    executePaymentCheckoutRequest
} from '../../services/paymentClient.js';

const details = {
    bookingId: 123,
    checkoutAttemptId: 'b37ed126-fd9a-430c-b9e1-0c82fc3a976e',
    email: 'guest@example.com',
    amountCents: 2500,
    currency: 'eur',
    paymentExpiresAt: '2026-11-26T12:10:00.000Z'
};
const payment = { id: '8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50', status: 'creating' };
const ok = (payload, status = 200) => new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
});

describe('Backend-to-payment communication', () => {
    test('sends payment history to the payment service', async () => {
        const request = jest.fn(async () => ok({ valid: true, action: 'create' }));
        const result = await planPaymentAttemptRequest(details, [], { request, paymentUrl: 'http://payment:3004' });
        expect(result.action).toBe('create');
        expect(request.mock.calls[0][0].pathname).toBe('/internal/payments/checkout/plan');
        expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ details, attempts: [] });
    });
    test('preserves booking/payment conflict errors from the payment service', async () => {
        const request = jest.fn(async () => ok({
            error: { code: 'BOOKING_ALREADY_PAID', message: 'Already paid' }
        }, 409));
        await expect(planPaymentAttemptRequest(details, [], { request })).rejects.toMatchObject({
            status: 409, code: 'BOOKING_ALREADY_PAID'
        });
    });
    test('rejects malformed or forged payment instructions', async () => {
        const request = jest.fn(async () => ok({ valid: true, action: 'reuse', paymentId: 'not-an-uuid' }));
        await expect(planPaymentAttemptRequest(details, [], { request })).rejects.toMatchObject({
            status: 502, code: 'INVALID_PAYMENT_SERVICE_RESPONSE'
        });
    });
    test('validates Stripe Session metadata against the persisted payment', async () => {
        const request = jest.fn(async () => ok({
            valid: true,
            bookingId: 123,
            paymentId: payment.id,
            checkoutAttemptId: details.checkoutAttemptId,
            stripeSessionId: 'cs_test_example',
            checkoutUrl: 'https://checkout.stripe.com/example',
            paymentExpiresAt: details.paymentExpiresAt,
            status: 'pending_payment',
            reused: false
        }));
        const result = await executePaymentCheckoutRequest(details, payment, { request });
        expect(result.stripeSessionId).toBe('cs_test_example');
        expect(request.mock.calls[0][0].pathname).toBe('/internal/payments/checkout/execute');
        expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ details, payment });
    });
    test('rejects an incorrect payment identifier from the service', async () => {
        const request = jest.fn(async () => ok({
            valid: true,
            bookingId: 123,
            paymentId: 'another-payment',
            checkoutAttemptId: details.checkoutAttemptId,
            stripeSessionId: 'cs_test_example',
            checkoutUrl: 'https://checkout.stripe.com/example',
            paymentExpiresAt: details.paymentExpiresAt,
            status: 'pending_payment',
            reused: false
        }));
        await expect(executePaymentCheckoutRequest(details, payment, { request })).rejects.toMatchObject({
            status: 502, code: 'INVALID_PAYMENT_SERVICE_RESPONSE'
        });
    });
    test('maps network failures to an actionable service error', async () => {
        const request = jest.fn(async () => { throw new Error('network'); });
        await expect(planPaymentAttemptRequest(details, [], { request })).rejects.toMatchObject({
            status: 502, code: 'PAYMENT_SERVICE_UNAVAILABLE'
        });
    });
});

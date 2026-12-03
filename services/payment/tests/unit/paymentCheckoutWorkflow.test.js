import { jest } from '@jest/globals';
import {
    planPaymentAttempt,
    executePaymentCheckout
} from '../../services/paymentCheckoutWorkflow.js';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const DETAILS = {
    bookingId: 123,
    checkoutAttemptId: 'b37ed126-fd9a-430c-b9e1-0c82fc3a976e',
    email: 'guest@example.com',
    amountCents: 2500,
    currency: 'eur',
    paymentExpiresAt: '2026-11-26T10:10:00.000Z'
};
const PAYMENT_ID = '8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50';
const session = {
    bookingId: DETAILS.bookingId,
    paymentId: PAYMENT_ID,
    checkoutAttemptId: DETAILS.checkoutAttemptId,
    stripeSessionId: 'cs_test_123',
    checkoutUrl: 'https://checkout.stripe.com/example'
};

function attempt(overrides = {}) {
    return {
        id: PAYMENT_ID,
        bookingId: DETAILS.bookingId,
        checkoutAttemptId: DETAILS.checkoutAttemptId,
        amountCents: DETAILS.amountCents,
        currency: DETAILS.currency,
        expiresAt: DETAILS.paymentExpiresAt,
        status: 'creating',
        stripeSessionId: null,
        ...overrides
    };
}
const time = { now: () => NOW };

function plan(attempts, details = DETAILS, options = time) {
    return planPaymentAttempt({ details, attempts }, options);
}

describe('Payment microservice: payment attempt policy', () => {
    test('requests persistence of a new payment attempt', () => {
        expect(plan([])).toEqual({ valid: true, action: 'create' });
    });
    test('reuses an existing matching attempt', () => {
        expect(plan([attempt({ status: 'pending_payment' })])).toEqual({
            valid: true, action: 'reuse', paymentId: PAYMENT_ID, status: 'pending_payment'
        });
    });
    test('refuses attempts after payment was completed', () => {
        expect(() => plan([attempt({ status: 'paid' })])).toThrow('already been paid');
    });
    test('rejects a conflicting active payment', () => {
        expect(() => plan([attempt({ checkoutAttemptId: 'b0f7ae17-c7ee-4e34-b5a5-29e1e7c0c709' })]))
            .toThrow('active payment attempt');
    });
    test('rejects changed details for an existing attempt', () => {
        expect(() => plan([attempt({ amountCents: 4000 })])).toThrow('different payment details');
    });
    test('rejects already expired payment windows', () => {
        try {
            plan([], DETAILS, { now: () => NOW + 600000 });
            throw new Error('Expected rejection');
        } catch (error) {
            expect(error).toMatchObject({ status: 409, code: 'PAYMENT_WINDOW_EXPIRED' });
        }
    });
    test('rejects malformed or forged payment data', () => {
        expect(() => plan([], { ...DETAILS, amountCents: -1 })).toThrow('invalid');
    });
});

describe('Payment microservice: Checkout execution policy', () => {
    test('creates Stripe Checkout only for a creating payment attempt', async () => {
        const createSession = jest.fn(async () => session);
        const result = await executePaymentCheckout({ details: DETAILS, payment: attempt() }, { ...time, createSession });
        expect(result).toMatchObject({
            valid: true,
            stripeSessionId: session.stripeSessionId,
            status: 'pending_payment',
            reused: false
        });
        expect(createSession).toHaveBeenCalledWith({ ...DETAILS, paymentId: PAYMENT_ID });
    });
    test('reuses stored Stripe Checkout and does not call Stripe twice', async () => {
        const createSession = jest.fn();
        const result = await executePaymentCheckout({
            details: DETAILS,
            payment: attempt({
                status: 'pending_payment',
                stripeSessionId: session.stripeSessionId,
                stripeCheckoutUrl: session.checkoutUrl
            })
        }, { ...time, createSession });
        expect(result.reused).toBe(true);
        expect(createSession).not.toHaveBeenCalled();
    });
    test('rejects stored payment metadata mismatches', async () => {
        await expect(executePaymentCheckout({
            details: DETAILS,
            payment: attempt({ amountCents: 5000 })
        }, time)).rejects.toMatchObject({ code: 'PAYMENT_DETAILS_CHANGED' });
    });
    test('rejects payments already completed', async () => {
        await expect(executePaymentCheckout({
            details: DETAILS,
            payment: attempt({ status: 'paid' })
        }, time)).rejects.toMatchObject({ code: 'PAYMENT_STATE_CHANGED' });
    });
    test('never returns Checkout when it expires during the Stripe request', async () => {
        let current = NOW;
        const createSession = jest.fn(async () => {
            current += 11 * 60 * 1000;
            return session;
        });
        await expect(executePaymentCheckout({
            details: DETAILS,
            payment: attempt()
        }, { now: () => current, createSession })).rejects.toMatchObject({ code: 'PAYMENT_WINDOW_EXPIRED' });
    });
});

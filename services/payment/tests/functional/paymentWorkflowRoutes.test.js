import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import app from '../../app.js';
import { createPaymentWorkflowRouter } from '../../routes/paymentWorkflowRoutes.js';
import { PaymentWorkflowError } from '../../services/paymentCheckoutWorkflow.js';

function testApp(plan, execute) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use(createPaymentWorkflowRouter({ plan, execute }));
    return testApp;
}

describe('Payment workflow HTTP API', () => {
    test('returns payment microservice planning instructions', async () => {
        const plan = jest.fn(() => ({ valid: true, action: 'create' }));
        const response = await request(testApp(plan, jest.fn()))
            .post('/internal/payments/checkout/plan')
            .send({ details: { bookingId: 7 }, attempts: [] })
            .expect(200);
        expect(response.body).toEqual({ valid: true, action: 'create' });
        expect(plan).toHaveBeenCalledWith({ details: { bookingId: 7 }, attempts: [] });
    });
    test('runs payment processing through the microservice', async () => {
        const execute = jest.fn(async () => ({ valid: true, reused: true }));
        const response = await request(testApp(jest.fn(), execute))
            .post('/internal/payments/checkout/execute')
            .send({ details: { bookingId: 7 }, payment: { id: 'test' } })
            .expect(200);
        expect(response.body.reused).toBe(true);
        expect(execute).toHaveBeenCalledTimes(1);
    });
    test('propagates payment business errors', async () => {
        const plan = () => { throw new PaymentWorkflowError(409, 'ACTIVE_PAYMENT_EXISTS', 'Conflict'); };
        const response = await request(testApp(plan, jest.fn()))
            .post('/internal/payments/checkout/plan')
            .send({})
            .expect(409);
        expect(response.body.error.code).toBe('ACTIVE_PAYMENT_EXISTS');
    });
    test('the application registers the payment-planning endpoint', async () => {
        const response = await request(app)
            .post('/internal/payments/checkout/plan')
            .send({})
            .expect(400);
        expect(response.body.error.code).toBe('INVALID_PAYMENT_DETAILS');
    });
});

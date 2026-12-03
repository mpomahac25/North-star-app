export class PaymentWorkflowClientError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export class PaymentEventClientError extends PaymentWorkflowClientError { }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function callPaymentWorkflow(path, payload, {
    request = fetch,
    paymentUrl = process.env.PAYMENT_URL || "http://localhost:3004"
} = {}, ErrorType = PaymentWorkflowClientError) {
    let response;

    try {
        response = await request(new URL(path, paymentUrl), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(path.endsWith("/execute") ? 15000 : 5000)
        });
    } catch {
        throw new ErrorType(502, "PAYMENT_SERVICE_UNAVAILABLE", "The payment service could not be reached.");
    }

    let result;

    try {
        result = await response.json();
    } catch {
        throw new ErrorType(
            502,
            "INVALID_PAYMENT_SERVICE_RESPONSE",
            "The payment service returned an invalid response."
        );
    }

    if (!response.ok) {
        const code = result?.error?.code;
        const message = result?.error?.message;

        if (
            response.status >= 400 &&
            response.status < 500 &&
            typeof code === "string" &&
            typeof message === "string"
        ) {
            throw new ErrorType(response.status, code, message);
        }

        if (response.status === 502 && code === "STRIPE_CHECKOUT_FAILED") {
            throw new ErrorType(502, code, "The payment service could not create Checkout.");
        }

        throw new ErrorType(502, "PAYMENT_SERVICE_ERROR", "The payment service could not process the request.");
    }

    if (result?.valid !== true) {
        throw new ErrorType(
            502,
            "INVALID_PAYMENT_SERVICE_RESPONSE",
            "The payment service returned an invalid result."
        );
    }

    return result;
}

export async function planPaymentAttemptRequest(details, attempts, options = {}) {
    const result = await callPaymentWorkflow("/internal/payments/checkout/plan", { details, attempts }, options);

    if (
        result.action === "create" &&
        result.stripeRequest?.metadata?.paymentGroupId === details.proposedPaymentGroupId
    ) {
        return result;
    }

    if (
        result.action === "reuse" &&
        UUID.test(result.paymentGroupId ?? "") &&
        ["creating", "pending_payment"].includes(result.status)
    ) {
        return result;
    }

    throw new PaymentWorkflowClientError(
        502,
        "INVALID_PAYMENT_SERVICE_RESPONSE",
        "Invalid payment preparation instruction."
    );
}

export async function executePaymentCheckoutRequest(details, payment, options = {}) {
    const result = await callPaymentWorkflow("/internal/payments/checkout/execute", { details, payment }, options);

    if (
        result.paymentGroupId !== payment?.id ||
        result.paymentExpiresAt !== details.paymentExpiresAt ||
        result.status !== "pending_payment" ||
        typeof result.reused !== "boolean" ||
        typeof result.stripeSessionId !== "string" ||
        !result.stripeSessionId.startsWith("cs_test_") ||
        typeof result.checkoutUrl !== "string" ||
        !result.checkoutUrl.startsWith("https://")
    ) {
        throw new PaymentWorkflowClientError(
            502,
            "INVALID_PAYMENT_SERVICE_RESPONSE",
            "The payment service returned unexpected Checkout information."
        );
    }

    return result;
}

export async function planVerifiedPaymentEvent({ event, payment }, options = {}) {
    const result = await callPaymentWorkflow(
        "/internal/payments/webhooks/plan",
        { event, payment },
        options,
        PaymentEventClientError
    );

    if (
        ![null, "paid", "failed", "expired"].includes(result.outcome) ||
        typeof result.shouldUpdate !== "boolean" ||
        typeof result.needsBookingUpdate !== "boolean" ||
        (
            result.shouldUpdate &&
            (!result.needsBookingUpdate || result.outcome === null)
        ) ||
        (result.needsBookingUpdate && result.outcome === null) ||
        (
            result.outcome === "paid" &&
            (
                typeof result.stripePaymentIntentId !== "string" ||
                !result.stripePaymentIntentId.startsWith("pi_")
            )
        ) ||
        (result.outcome !== "paid" && result.stripePaymentIntentId != null)
    ) {
        throw new PaymentEventClientError(
            503,
            "INVALID_PAYMENT_RESPONSE",
            "The payment service returned an invalid instruction."
        );
    }

    return result;
}

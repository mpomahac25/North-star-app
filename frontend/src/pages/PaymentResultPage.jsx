import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, Check, Clock, CreditCard, RefreshCw } from "lucide-react";
import { fetchPaymentSessionStatus } from "../api";
import {
    finalizePreparedPayment,
    isPaymentConfirmed,
    isPaymentUnsuccessful,
    isValidSessionId,
    loadPreparedCart,
    validatePaymentResponse,
} from "../utils/cartBookingStorage";
import { loadGuestTicketAccess, preserveGuestTicketAccess } from "../utils/ticketAccess";
import TicketActions from "../components/TicketActions";
import "./CheckoutPage.css";

const MAX_POLL_ATTEMPTS = 10;
const POLL_INTERVAL_MS = 2000;
const euro = new Intl.NumberFormat("fi-FI", {
    style: "currency",
    currency: "EUR",
});

function getResultState(payment, error, checking, cancelled) {
    if (isPaymentConfirmed(payment)) {
        return {
            title: "Booking confirmed",
            message: "Your payment was received and all your bookings are confirmed.",
            icon: Check,
            style: "success",
            statusLabel: "Paid",
        };
    }

    if (isPaymentUnsuccessful(payment)) {
        return {
            title: "Payment not confirmed",
            message:
                "This payment has ended without a successful purchase. Return to checkout to reserve available seats again.",
            icon: AlertCircle,
            style: "warning",
            statusLabel: payment.status,
        };
    }

    if (payment?.status === "paid") {
        return {
            title: "Payment received",
            message: "We are still confirming your bookings. Do not start another payment.",
            icon: Clock,
            style: "warning",
            statusLabel: "Confirming bookings",
        };
    }

    if (error) {
        return {
            title: "Payment status unavailable",
            message:
                "We could not verify the payment. Check its status again before trying to pay.",
            icon: AlertCircle,
            style: "warning",
            statusLabel: "Unverified",
        };
    }

    if (cancelled && !checking) {
        return {
            title: "Payment was not completed",
            message:
                "No successful payment has been confirmed yet. Returning from Stripe does not cancel the underlying payment or bookings.",
            icon: AlertCircle,
            style: "warning",
            statusLabel: "Awaiting payment",
        };
    }

    return {
        title: checking ? "Verifying your payment..." : "Awaiting payment confirmation",
        message:
            "We will confirm your booking once the payment service verifies the result. Do not pay again while confirmation is pending.",
        icon: Clock,
        style: "warning",
        statusLabel: "Pending confirmation",
    };
}

function PaymentResultContent({ sessionId, cancelled, prepared }) {
    const [payment, setPayment] = useState(null);
    const [errorMessage, setErrorMessage] = useState("");
    const [storageWarning, setStorageWarning] = useState(false);
    const [isChecking, setIsChecking] = useState(true);
    const [retryAvailable, setRetryAvailable] = useState(false);
    const [refreshTrigger, setRefreshTrigger] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        let timer = null;
        let attempts = 0;

        async function checkStatus() {
            attempts += 1;

            try {
                const response = await fetchPaymentSessionStatus(sessionId, controller.signal);
                const matchingPreparation =
                    prepared?.payment?.stripeSessionId === sessionId ? prepared : undefined;
                const data = validatePaymentResponse(response, {
                    sessionId,
                    prepared: matchingPreparation,
                });

                if (controller.signal.aborted) {
                    return;
                }

                const deadlinePassed = Date.parse(data.paymentExpiresAt) <= Date.now();
                setPayment(data);
                setErrorMessage("");
                setRetryAvailable(data.status === "pending_payment" && !deadlinePassed);

                if (isPaymentConfirmed(data) || isPaymentUnsuccessful(data)) {
                    const accessSaved = !isPaymentConfirmed(data) || preserveGuestTicketAccess(data, matchingPreparation);
                    setStorageWarning(!accessSaved || !finalizePreparedPayment(data));
                    setIsChecking(false);
                    return;
                }

                // A cancelled visit may still have an open, reusable session.
                // A paid-but-unsynchronized purchase must be checked again.
                const shouldPoll = !cancelled || data.status === "paid" || deadlinePassed;

                if (shouldPoll && attempts < MAX_POLL_ATTEMPTS) {
                    timer = window.setTimeout(checkStatus, POLL_INTERVAL_MS);
                } else {
                    setIsChecking(false);
                }
            } catch (error) {
                if (!controller.signal.aborted) {
                    setErrorMessage(error.message || "Could not verify the payment status.");
                    setRetryAvailable(false);
                    setIsChecking(false);
                }
            }
        }

        void checkStatus();

        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [sessionId, cancelled, prepared, refreshTrigger]);

    function refreshStatus() {
        setIsChecking(true);
        setErrorMessage("");
        setRefreshTrigger((value) => value + 1);
    }

    const result = getResultState(payment, errorMessage, isChecking, cancelled);
    const ResultIcon = result.icon;
    const confirmed = isPaymentConfirmed(payment);
    const unsuccessful = isPaymentUnsuccessful(payment);
    const canRetry =
        cancelled &&
        !isChecking &&
        !errorMessage &&
        retryAvailable &&
        prepared?.payment?.stripeSessionId === sessionId;
    const backPath = prepared?.origin === "reservation" ? "/profile" : "/checkout";

    return (
        <section className="payment-card result-card" aria-labelledby="payment-result-heading">
            {confirmed ? (
                <div className="figma-success-hero">
                    <div className="figma-success-badge">
                        <Check size={28} strokeWidth={2.75} />
                    </div>
                    <h1 id="payment-result-heading" className="payment-card-title">
                        {result.title}
                    </h1>
                    <p className="payment-card-caption">{result.message}</p>
                </div>
            ) : (
                <div className="payment-card-header">
                    <div className={`payment-card-icon ${result.style}`}>
                        <ResultIcon size={22} />
                    </div>
                    <div>
                        <h1 id="payment-result-heading" className="payment-card-title">
                            {result.title}
                        </h1>
                        <p className="payment-card-caption">{result.message}</p>
                    </div>
                </div>
            )}

            {confirmed && (
                <div className="payment-alert payment-alert-success" role="status">
                    Payment verified. Your tickets are ready.
                </div>
            )}
            {errorMessage && (
                <div className="payment-alert payment-alert-error" role="alert">
                    {errorMessage}
                </div>
            )}
            {storageWarning && (
                <div className="payment-alert payment-alert-warning" role="alert">
                    The payment outcome was verified, but your local checkout could not be updated.
                    Refresh the status to retry the cleanup.
                </div>
            )}

            {payment && (
                <div className="result-details-grid">
                    <div className="result-detail-item">
                        <span className="result-detail-label">Booking references</span>
                        <span className="result-detail-value gold">
                            {payment.bookings.map(({ bookingId }) => `#${bookingId}`).join(", ")}
                        </span>
                    </div>
                    <div className="result-detail-item">
                        <span className="result-detail-label">Status</span>
                        <span className={`result-detail-value ${confirmed ? "success" : ""}`}>
                            {result.statusLabel}
                        </span>
                    </div>
                    <div className="result-detail-item">
                        <span className="result-detail-label">Total</span>
                        <span className="result-detail-value">
                            {euro.format(payment.amountCents / 100)}
                        </span>
                    </div>
                    {payment.paidAt && (
                        <div className="result-detail-item">
                            <span className="result-detail-label">Payment date</span>
                            <span className="result-detail-value">
                                {new Date(payment.paidAt).toLocaleDateString("fi-FI", {
                                    timeZone: "Europe/Helsinki",
                                })}
                            </span>
                        </div>
                    )}
                    <div className="result-detail-item">
                        <span className="result-detail-label">Payment reference</span>
                        <span className="result-detail-value" style={{ overflowWrap: "anywhere" }}>
                            {payment.paymentGroupId}
                        </span>
                    </div>
                </div>
            )}

            {confirmed && (
                <TicketActions paymentGroupId={payment.paymentGroupId}
                    guestBookings={loadGuestTicketAccess(payment, prepared)} />
            )}

            <div className="result-actions">
                {confirmed && (
                    <Link to="/explore" className="payment-btn-primary">
                        Explore movies
                    </Link>
                )}
                {unsuccessful && (
                    <Link to={backPath} className="payment-btn-primary">
                        {backPath === "/profile" ? "Return to Profile" : "Return to Checkout"}
                    </Link>
                )}
                {canRetry && (
                    <Link to="/checkout" className="payment-btn-primary">
                        <CreditCard size={16} />
                        <span>Retry Payment</span>
                    </Link>
                )}
                {((!confirmed && !unsuccessful) || storageWarning) && (
                    <button
                        className="payment-btn-secondary"
                        type="button"
                        disabled={isChecking}
                        onClick={refreshStatus}
                    >
                        <RefreshCw size={16} />
                        <span>{isChecking ? "Checking status..." : "Refresh status"}</span>
                    </button>
                )}
                <Link to="/cart" className="payment-btn-secondary">
                    Back to Cart
                </Link>
            </div>
        </section>
    );
}

export default function PaymentResultPage({ cancelled = false }) {
    const [searchParams] = useSearchParams();
    const [prepared] = useState(loadPreparedCart);
    const sessionId =
        searchParams.get("session_id") || (cancelled ? prepared?.payment?.stripeSessionId : null);
    const validSession = isValidSessionId(sessionId);

    return (
        <div className="payment-page">
            <div className="payment-shell">
                <div className="payment-top-bar">
                    <Link to="/checkout" className="payment-back-link">
                        <ArrowLeft size={16} />
                        <span>Back to Checkout</span>
                    </Link>
                    <ol className="checkout-stepper" aria-label="Checkout progress">
                        <li className="checkout-step completed">
                            <span className="checkout-step-num">01</span>
                            <span>Cart</span>
                        </li>
                        <li className="checkout-step-divider" aria-hidden="true">
                            /
                        </li>
                        <li className={`checkout-step ${cancelled ? "active" : "completed"}`}>
                            <span className="checkout-step-num">02</span>
                            <span>Payment</span>
                        </li>
                        <li className="checkout-step-divider" aria-hidden="true">
                            /
                        </li>
                        <li className={`checkout-step ${cancelled ? "" : "active"}`}>
                            <span className="checkout-step-num">03</span>
                            <span>Confirmation</span>
                        </li>
                    </ol>
                </div>

                {validSession ? (
                    <PaymentResultContent
                        key={`${sessionId}:${cancelled}`}
                        sessionId={sessionId}
                        cancelled={cancelled}
                        prepared={prepared}
                    />
                ) : (
                    <section className="payment-card result-card">
                        <div className="payment-card-header">
                            <div className="payment-card-icon warning">
                                <AlertCircle size={22} />
                            </div>
                            <div>
                                <h1 className="payment-card-title">
                                    {cancelled
                                        ? "Payment status unavailable"
                                        : "Missing payment session"}
                                </h1>
                                <p className="payment-card-caption">
                                    The payment result could not be verified.
                                </p>
                            </div>
                        </div>
                        <div className="payment-alert payment-alert-warning" role="alert">
                            {cancelled
                                ? "Returning from Stripe does not establish whether payment succeeded. Return to the existing checkout before starting another purchase."
                                : "We cannot verify payment without a valid Stripe session identifier."}
                        </div>
                        <div className="result-actions">
                            <Link to="/checkout" className="payment-btn-primary">
                                Return to Checkout
                            </Link>
                            <Link to="/cart" className="payment-btn-secondary">
                                Back to Cart
                            </Link>
                        </div>
                    </section>
                )}
            </div>
        </div>
    );
}

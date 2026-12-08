import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, CreditCard, ExternalLink, Film, Lock, ShieldCheck, Ticket } from "lucide-react";
import {
    cancelBooking,
    createBookingBatch,
    createPaymentCheckoutSession,
    fetchCustomerBookings,
    fetchPaymentSessionStatus,
} from "../api";
import { loadCartItems } from "../utils/cartStorage";
import {
    buildBookingItems,
    getCartSelectionKey,
    getPaymentResultUrl,
    isValidBookingId,
    loadPreparedCart,
    paymentBookingReferences,
    removeBookedCartItems,
    savePreparedCart,
    validatePaymentResponse,
} from "../utils/cartBookingStorage";
import { prepareExistingReservation, validateBookingResponse } from "../utils/bookingCheckout";
import { formatSeatLabel, formatSeatSummary } from "../utils/seatMapLayout";
import "./CheckoutPage.css";

const euro = new Intl.NumberFormat("fi-FI", {
    style: "currency",
    currency: "EUR",
});

function formatCurrencyCents(cents) {
    return euro.format(cents / 100);
}

function SummaryItemPoster({ posterUrl, title }) {
    const [hasError, setHasError] = useState(false);

    if (posterUrl && !hasError) {
        return (
            <img
                src={posterUrl}
                alt={`${title} poster`}
                className="summary-item-poster"
                onError={() => setHasError(true)}
            />
        );
    }

    return (
        <div className="summary-item-poster-fallback" aria-hidden="true">
            <Film size={20} />
        </div>
    );
}

function CheckoutSummary({ items, bookings, totalCents, isFinal }) {
    const bookingsByScreening = new Map(
        bookings.map((booking) => [String(booking.screeningId), booking]),
    );
    const bookingsById = new Map(
        bookings.map((booking) => [`booking-${booking.bookingId}`, booking]),
    );
    const ticketCount = items.reduce((total, item) => total + item.seats.length, 0);

    return (
        <aside className="payment-card checkout-summary-card" aria-label="Order summary">
            <div className="payment-card-header">
                <div className="payment-card-icon gold">
                    <Ticket size={20} />
                </div>
                <div>
                    <h2 className="payment-card-title">Booking summary</h2>
                    <p className="payment-card-caption">{ticketCount} tickets</p>
                </div>
            </div>

            {items.length > 0 ? (
                <ul className="summary-item-list">
                    {items.map((item) => {
                        const booking =
                            bookingsById.get(item.id) ??
                            bookingsByScreening.get(String(item.screeningId));

                        return (
                            <li className="summary-item" key={item.id}>
                                <div className="summary-item-main">
                                    <SummaryItemPoster
                                        posterUrl={item.posterUrl}
                                        title={item.movieTitle}
                                    />
                                    <div className="summary-item-info">
                                        <p className="summary-item-title">{item.movieTitle}</p>
                                        <p className="summary-item-meta">
                                            {item.theatre}
                                            {" \u00b7 "}
                                            {item.showtime}
                                        </p>
                                        <p className="summary-item-meta">
                                            {formatSeatSummary(item.seats)}
                                        </p>

                                        {booking?.tickets.map((ticket) => (
                                            <p
                                                className="summary-item-meta"
                                                key={`${ticket.row}:${ticket.number}`}
                                            >
                                                {ticket.row === 0
                                                    ? `Wheelchair space ${formatSeatLabel(ticket)}`
                                                    : `Seat ${formatSeatLabel(ticket)}`}
                                                : {ticket.ticketType}
                                                {ticket.discountType
                                                    ? ` (${ticket.discountType} discount)`
                                                    : ""}
                                                {" - "}
                                                {formatCurrencyCents(ticket.priceCents)}
                                            </p>
                                        ))}

                                        {booking?.reservationExpiresAt && (
                                            <p className="summary-item-meta">
                                                Pay before{" "}
                                                {new Date(
                                                    booking.reservationExpiresAt,
                                                ).toLocaleString("fi-FI")}
                                            </p>
                                        )}
                                    </div>
                                </div>
                                <span className="summary-item-price">
                                    {formatCurrencyCents(booking?.amountCents ?? item.priceCents)}
                                </span>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <div className="summary-placeholder-box">
                    <p className="summary-placeholder-title">No cart items</p>
                    <Link to="/explore">Explore movies</Link>
                </div>
            )}

            <div className="summary-divider" />
            <div className="summary-total-row">
                <span className="summary-total-label">
                    {isFinal ? "Final total" : "Estimated total"}
                </span>
                <span className="summary-total-value">{formatCurrencyCents(totalCents)}</span>
            </div>
            <p className="summary-footnote">
                {isFinal
                    ? "The booking service has calculated your final ticket prices."
                    : "Any applicable loyalty discounts will be included when your seats are reserved."}
            </p>
        </aside>
    );
}

export default function CheckoutPage({ user, authState }) {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const reservationIdParam = searchParams.get("bookingId");
    const requestedBookingId = /^\d+$/.test(reservationIdParam ?? "")
        ? Number(reservationIdParam)
        : null;
    const reservationRequested = reservationIdParam !== null;

    const [cart, setCart] = useState(loadCartItems);
    const [prepared, setPrepared] = useState(loadPreparedCart);
    const [reservation, setReservation] = useState(null);
    const [guestEmail, setGuestEmail] = useState("");
    const [operation, setOperation] = useState(null);
    const [errorMessage, setErrorMessage] = useState("");
    const [reservationError, setReservationError] = useState("");

    const busyRef = useRef(false);
    const mountedRef = useRef(false);

    const authReady = authState === "signed-in" || authState === "signed-out";
    const customerKey = user ? `user:${user.id ?? user.email}` : "guest";
    const preparedForCustomer = authReady && prepared?.customerKey === customerKey;
    const paymentStarted = Boolean(prepared?.paymentStarted || prepared?.payment);
    const fromReservation = prepared?.origin === "reservation";
    const requestedReservationMatches =
        !reservationRequested ||
        prepared?.bookings.some((booking) => booking.bookingId === requestedBookingId);
    const matchingPreparation =
        preparedForCustomer &&
        requestedReservationMatches &&
        (fromReservation || prepared.selectionKey === getCartSelectionKey(cart.items));
    const activeCheckout =
        preparedForCustomer &&
        requestedReservationMatches &&
        (matchingPreparation || paymentStarted)
            ? prepared
            : null;
    const completedReservation =
        authReady && reservation?.customerKey === customerKey ? reservation : null;
    const confirmed = completedReservation ?? activeCheckout;
    const items = confirmed?.items ?? (reservationRequested ? [] : cart.items);
    const bookings = confirmed?.bookings ?? [];
    const ticketCount = items.reduce((total, item) => total + item.seats.length, 0);
    const estimatedTotal = items.reduce((total, item) => total + item.priceCents, 0);
    const totalCents = confirmed?.amountCents ?? estimatedTotal;
    const contactEmail = user?.email ?? (preparedForCustomer ? prepared.email : guestEmail);
    const isSubmitting = operation !== null;

    const canPrepare =
        authReady &&
        !cart.storageUnavailable &&
        !isSubmitting &&
        !reservationRequested &&
        !prepared &&
        !reservation &&
        items.length > 0;
    const canPay = Boolean(activeCheckout && activeCheckout.selectionKey !== null && !isSubmitting);
    const canRelease = preparedForCustomer && !paymentStarted && !fromReservation && !isSubmitting;

    useEffect(() => {
        mountedRef.current = true;

        // The browser may restore this page from its back-forward cache
        // after leaving Stripe, rather than mounting a new React component.
        function restoreCheckout(event) {
            if (event.persisted) {
                busyRef.current = false;
                setOperation(null);
                setCart(loadCartItems());
                setPrepared(loadPreparedCart());
            }
        }

        window.addEventListener("pageshow", restoreCheckout);

        return () => {
            mountedRef.current = false;
            window.removeEventListener("pageshow", restoreCheckout);
        };
    }, []);

    useEffect(() => {
        if (!prepared || paymentStarted || fromReservation) {
            return;
        }

        const remaining = Date.parse(prepared.holdExpiresAt) - Date.now();
        const timer = window.setTimeout(
            () => {
                // Payment creation can begin just as the original hold expires.
                // The persisted record is updated before that request is sent.
                const current = loadPreparedCart();

                if (
                    current?.paymentStarted ||
                    current?.payment ||
                    current?.origin === "reservation"
                ) {
                    return;
                }

                if (!current) {
                    savePreparedCart(null);
                    setPrepared(null);
                    setErrorMessage("Your seat hold has expired. Please reserve your seats again.");
                }
            },
            Math.max(0, remaining),
        );

        return () => window.clearTimeout(timer);
    }, [prepared, paymentStarted, fromReservation]);

    useEffect(() => {
        if (
            !reservationRequested ||
            !isValidBookingId(requestedBookingId) ||
            !user ||
            prepared ||
            !authReady
        ) {
            return;
        }

        const controller = new AbortController();

        async function loadReservation() {
            try {
                const result = await fetchCustomerBookings(controller.signal);
                const booking = result.bookings?.find(
                    (item) => item.bookingId === requestedBookingId,
                );

                if (!booking) {
                    throw new Error("This reservation was not found in your account.");
                }

                const record = prepareExistingReservation(booking, user, result.bookings);

                if (controller.signal.aborted) {
                    return;
                }

                const existing = loadPreparedCart();

                if (existing) {
                    setPrepared(existing);
                    return;
                }

                if (!savePreparedCart(record)) {
                    throw new Error("Browser session storage is required to continue checkout.");
                }

                setPrepared(record);
                setReservationError("");
            } catch (error) {
                if (!controller.signal.aborted) {
                    setReservationError(error.message || "Could not load your reservation.");
                }
            }
        }

        void loadReservation();
        return () => controller.abort();
    }, [reservationRequested, requestedBookingId, user, prepared, authReady]);

    async function prepareBookings(mode) {
        if (!canPrepare || busyRef.current) {
            return;
        }

        setErrorMessage("");

        if (
            typeof contactEmail !== "string" ||
            contactEmail.trim().length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())
        ) {
            setErrorMessage("Please provide a valid email address.");
            return;
        }

        if (mode === "pay_later" && (!user || ticketCount > 6)) {
            setErrorMessage(
                "Pay-later reservations require an account and no more than six tickets.",
            );
            return;
        }

        const existing = loadPreparedCart();

        if (existing) {
            setPrepared(existing);
            setErrorMessage("An existing checkout must be resolved first.");
            return;
        }

        if (!savePreparedCart(null)) {
            setErrorMessage("Browser session storage is required to safely prepare your booking.");
            return;
        }

        busyRef.current = true;
        setOperation("reserve");

        try {
            const result = await createBookingBatch({
                email: contactEmail.trim(),
                mode,
                items: buildBookingItems(items),
            });

            validateBookingResponse(result, items, mode, !user);

            const record = {
                ...result,
                origin: "cart",
                selectionKey: getCartSelectionKey(items),
                customerKey,
                email: contactEmail.trim(),
                items,
            };

            if (mode === "pay_later") {
                setReservation(record);

                if (!removeBookedCartItems(result.bookings)) {
                    setErrorMessage(
                        "Your reservation succeeded, but the shopping cart could not be updated.",
                    );
                }

                return;
            }

            setPrepared(record);

            if (!savePreparedCart(record)) {
                setErrorMessage(
                    "Your seats were reserved, but browser storage failed. Keep this page open or release your seats.",
                );
            }
        } catch (error) {
            setErrorMessage(error.message || "Could not reserve your seats.");
        } finally {
            busyRef.current = false;
            setOperation(null);
        }
    }

    async function releaseSeats() {
        if (!canRelease || busyRef.current) {
            return;
        }

        busyRef.current = true;
        setOperation("release");
        setErrorMessage("");

        try {
            const results = await Promise.allSettled(
                prepared.bookings.map((booking) =>
                    cancelBooking(booking.bookingId, booking.bookingAccessToken),
                ),
            );
            const remaining = prepared.bookings.filter(
                (_, index) => results[index].status === "rejected",
            );
            const holdStillActive = Date.parse(prepared.holdExpiresAt) > Date.now();
            const next =
                remaining.length && holdStillActive
                    ? {
                          ...prepared,
                          selectionKey: null,
                          bookings: remaining,
                          amountCents: remaining.reduce(
                              (total, booking) => total + booking.amountCents,
                              0,
                          ),
                      }
                    : null;

            setPrepared(next);

            if (!savePreparedCart(next)) {
                setErrorMessage(
                    "Browser storage could not be updated. Please reload before starting another checkout.",
                );
            } else if (next) {
                setErrorMessage(
                    "Some seats could not be released. You may retry or allow the remaining hold to expire.",
                );
            }
        } finally {
            busyRef.current = false;
            setOperation(null);
        }
    }

    function leaveReservationCheckout() {
        if (!fromReservation || paymentStarted || !preparedForCustomer || busyRef.current) {
            return;
        }

        if (!savePreparedCart(null)) {
            setErrorMessage("Browser storage could not be updated.");
            return;
        }

        navigate("/profile");
    }

    async function beginPayment() {
        if (!canPay || busyRef.current) {
            return;
        }

        busyRef.current = true;
        setOperation("payment");
        setErrorMessage("");
        let redirecting = false;

        try {
            if (prepared.payment) {
                const sessionId = prepared.payment.stripeSessionId;
                const status = validatePaymentResponse(await fetchPaymentSessionStatus(sessionId), {
                    prepared,
                    sessionId,
                });

                if (
                    status.status !== "pending_payment" ||
                    Date.parse(status.paymentExpiresAt) <= Date.now()
                ) {
                    if (mountedRef.current) {
                        navigate(getPaymentResultUrl(sessionId));
                    }
                    return;
                }
            }

            const starting = { ...prepared, paymentStarted: true };

            if (!savePreparedCart(starting)) {
                throw new Error("Browser storage is required to safely start payment.");
            }

            setPrepared(starting);

            const payment = validatePaymentResponse(
                await createPaymentCheckoutSession(paymentBookingReferences(starting.bookings)),
                { prepared: starting, checkout: true },
            );
            const updated = { ...starting, payment };

            setPrepared(updated);

            if (!savePreparedCart(updated)) {
                throw new Error(
                    "Could not save your payment reference. Please retry without leaving this page.",
                );
            }

            if (mountedRef.current) {
                window.location.assign(payment.checkoutUrl);
                redirecting = true;
            }
        } catch (error) {
            // A definite validation rejection on the first attempt means no
            // payment was created. Network and server errors are ambiguous.
            const rejectedBeforeCreation =
                !paymentStarted &&
                ([400, 403, 404].includes(error.status) ||
                    [
                        "BOOKING_NOT_AVAILABLE",
                        "SELECTION_EXPIRED",
                        "RESERVATION_DEADLINE_PASSED",
                        "SCREENING_STARTED",
                    ].includes(error.code));

            if (rejectedBeforeCreation && savePreparedCart(prepared)) {
                setPrepared(prepared);
            }

            const expiredWithoutReference =
                paymentStarted &&
                !prepared.payment &&
                [
                    "PAYMENT_WINDOW_EXPIRED",
                    "BOOKING_NOT_AVAILABLE",
                    "PAYMENT_ATTEMPT_FINISHED",
                ].includes(error.code);

            setErrorMessage(
                expiredWithoutReference
                    ? "The payment could not be recovered automatically. Contact the cinema with your booking references before starting another purchase."
                    : error.message ||
                          "Could not start payment. Retry this checkout before reserving again.",
            );
        } finally {
            if (!redirecting) {
                busyRef.current = false;
                setOperation(null);
            }
        }
    }

    const backPath = reservationRequested || fromReservation ? "/profile" : "/cart";
    let paymentButtonLabel = "Proceed to Stripe Checkout";

    if (operation === "payment") {
        paymentButtonLabel = "Redirecting to Stripe...";
    } else if (paymentStarted) {
        paymentButtonLabel = "Retry Payment";
    }

    return (
        <div className="payment-page">
            <div className="payment-shell">
                <div className="payment-top-bar">
                    <Link
                        to={backPath}
                        className="payment-back-link"
                        onClick={(event) => {
                            if (busyRef.current) {
                                event.preventDefault();
                            }
                        }}
                    >
                        <ArrowLeft size={16} />
                        <span>{backPath === "/profile" ? "Back to Profile" : "Back to Cart"}</span>
                    </Link>
                    <ol className="checkout-stepper" aria-label="Checkout progress">
                        <li className="checkout-step completed">
                            <span className="checkout-step-num">01</span>
                            <span>Cart</span>
                        </li>
                        <li className="checkout-step-divider" aria-hidden="true">
                            /
                        </li>
                        <li
                            className={`checkout-step ${completedReservation ? "completed" : "active"}`}
                        >
                            <span className="checkout-step-num">02</span>
                            <span>Payment</span>
                        </li>
                        <li className="checkout-step-divider" aria-hidden="true">
                            /
                        </li>
                        <li className={`checkout-step ${completedReservation ? "active" : ""}`}>
                            <span className="checkout-step-num">03</span>
                            <span>Confirmation</span>
                        </li>
                    </ol>
                </div>

                <header className="payment-header">
                    <h1 className="payment-title">
                        {completedReservation ? "Reservation confirmed" : "Complete your payment"}
                    </h1>
                    <p className="payment-subtitle">
                        Reserve your seats and review the final ticket prices.
                    </p>
                </header>

                {errorMessage && (
                    <div className="payment-alert payment-alert-error" role="alert">
                        {errorMessage}
                    </div>
                )}
                {authState === "unavailable" && (
                    <div className="payment-alert payment-alert-error" role="alert">
                        Your sign-in status could not be verified. Please reload the page.
                    </div>
                )}
                {cart.storageUnavailable && !activeCheckout && (
                    <div className="payment-alert payment-alert-error" role="alert">
                        Browser session storage is unavailable. Checkout cannot safely continue.
                    </div>
                )}

                <div className="checkout-grid">
                    <section className="payment-card">
                        <div className="payment-card-header">
                            <div className="payment-card-icon">
                                <CreditCard size={20} />
                            </div>
                            <div>
                                <h2 className="payment-card-title">Booking details</h2>
                                <p className="payment-card-caption">
                                    Review your reservation before payment.
                                </p>
                            </div>
                        </div>
                        <form
                            className="checkout-form"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void prepareBookings("checkout");
                            }}
                        >
                            {!completedReservation && (
                                <div className="payment-field">
                                    <label className="payment-label" htmlFor="checkout-email">
                                        Email address
                                    </label>
                                    <input
                                        id="checkout-email"
                                        className="payment-input"
                                        type="email"
                                        autoComplete="email"
                                        maxLength={254}
                                        required
                                        value={contactEmail}
                                        readOnly={Boolean(user || prepared)}
                                        disabled={!authReady || isSubmitting}
                                        onChange={(event) => setGuestEmail(event.target.value)}
                                    />
                                    {!user && (
                                        <span className="payment-hint">
                                            You can purchase tickets without an account.
                                        </span>
                                    )}
                                </div>
                            )}

                            <div className="payment-field">
                                <span id="checkout-booking-id-label" className="payment-label">
                                    Booking ID
                                </span>
                                <div
                                    className="payment-readonly-value"
                                    aria-labelledby="checkout-booking-id-label"
                                >
                                    {bookings.length
                                        ? bookings
                                              .map((booking) => `#${booking.bookingId}`)
                                              .join(", ")
                                        : "No active booking"}
                                </div>
                            </div>

                            {!prepared && !reservation && !reservationRequested && (
                                <div className="payment-alert payment-alert-warning" role="status">
                                    {items.length
                                        ? "Your seats have not been reserved yet."
                                        : "Your cart is empty."}
                                </div>
                            )}
                            {reservationRequested && !prepared && (
                                <div className="payment-alert payment-alert-warning" role="status">
                                    {!isValidBookingId(requestedBookingId)
                                        ? "A valid reservation reference is required."
                                        : authState === "signed-out"
                                          ? "Sign in to pay for an existing reservation."
                                          : reservationError || "Checking your reservation..."}
                                </div>
                            )}
                            {activeCheckout && !paymentStarted && !fromReservation && (
                                <div className="payment-alert payment-alert-success" role="status">
                                    Seats reserved until{" "}
                                    {new Date(prepared.holdExpiresAt).toLocaleTimeString("fi-FI")}.
                                    Review your final ticket prices.
                                </div>
                            )}
                            {activeCheckout && !paymentStarted && fromReservation && (
                                <div className="payment-alert payment-alert-success" role="status">
                                    Your existing reservation is ready for payment.
                                </div>
                            )}
                            {activeCheckout && paymentStarted && (
                                <div className="payment-alert payment-alert-warning" role="status">
                                    {prepared.payment
                                        ? `Payment window ends at ${new Date(prepared.payment.paymentExpiresAt).toLocaleTimeString("fi-FI")}. Retry the same payment or check its status.`
                                        : "A payment attempt may already exist. Retry this checkout to recover it; do not make a new booking."}
                                </div>
                            )}
                            {activeCheckout && !matchingPreparation && paymentStarted && (
                                <p className="payment-hint">
                                    This checkout contains your previously reserved selection, not
                                    the updated cart.
                                </p>
                            )}
                            {prepared && authReady && !activeCheckout && (
                                <div className="payment-alert payment-alert-warning" role="status">
                                    {!preparedForCustomer
                                        ? "An existing checkout belongs to another customer session. Return to that session to resolve it."
                                        : !requestedReservationMatches
                                          ? "Another checkout is already in progress. Resolve it before paying this reservation."
                                          : "Your cart has changed since your seats were reserved. Release the existing seats before continuing."}
                                    {preparedForCustomer && !requestedReservationMatches && (
                                        <Link to="/checkout" className="payment-btn-secondary">
                                            Open existing checkout
                                        </Link>
                                    )}
                                </div>
                            )}
                            {completedReservation && (
                                <div className="payment-alert payment-alert-success" role="status">
                                    Your reservation was successful. Payment is required at least
                                    two hours before each screening.
                                </div>
                            )}

                            {!prepared && !reservation && !reservationRequested && (
                                <>
                                    <button
                                        className="payment-btn-primary"
                                        type="submit"
                                        disabled={!canPrepare}
                                    >
                                        {operation === "reserve"
                                            ? "Reserving seats..."
                                            : "Reserve seats"}
                                    </button>
                                    {user && (
                                        <button
                                            className="payment-btn-secondary"
                                            type="button"
                                            disabled={!canPrepare || ticketCount > 6}
                                            onClick={() => prepareBookings("pay_later")}
                                        >
                                            Reserve now, pay later
                                        </button>
                                    )}
                                    {user && ticketCount > 6 && (
                                        <p className="payment-hint">
                                            Purchases exceeding six tickets require immediate
                                            payment.
                                        </p>
                                    )}
                                </>
                            )}
                            {preparedForCustomer && !paymentStarted && !fromReservation && (
                                <button
                                    className="payment-btn-secondary"
                                    type="button"
                                    disabled={!canRelease}
                                    onClick={releaseSeats}
                                >
                                    Release reserved seats
                                </button>
                            )}
                            {preparedForCustomer && !paymentStarted && fromReservation && (
                                <button
                                    className="payment-btn-secondary"
                                    type="button"
                                    disabled={isSubmitting}
                                    onClick={leaveReservationCheckout}
                                >
                                    Pay later instead
                                </button>
                            )}

                            {completedReservation ? (
                                <Link to="/profile" className="payment-btn-primary">
                                    View your reservations
                                </Link>
                            ) : (
                                <>
                                    <div className="stripe-security-box">
                                        <div className="stripe-security-row">
                                            <Lock size={16} className="stripe-security-icon" />
                                            <span>
                                                Card details are entered only on Stripe&apos;s
                                                secure checkout page.
                                            </span>
                                        </div>
                                        <div className="stripe-security-row">
                                            <ShieldCheck
                                                size={16}
                                                className="stripe-security-icon"
                                            />
                                            <span>
                                                The booking service verifies your seats and final
                                                ticket prices.
                                            </span>
                                        </div>
                                    </div>
                                    <button
                                        className="payment-btn-primary"
                                        type="button"
                                        disabled={!canPay}
                                        onClick={beginPayment}
                                    >
                                        <span>{paymentButtonLabel}</span>
                                        <ExternalLink size={16} />
                                    </button>
                                    {activeCheckout?.payment && (
                                        <Link
                                            className="payment-btn-secondary"
                                            to={getPaymentResultUrl(
                                                activeCheckout.payment.stripeSessionId,
                                            )}
                                        >
                                            Check payment status
                                        </Link>
                                    )}
                                    <p className="stripe-powered-note">
                                        Payments powered by <strong>Stripe</strong> - Test sandbox
                                        mode
                                    </p>
                                </>
                            )}
                        </form>
                    </section>

                    <CheckoutSummary
                        items={items}
                        bookings={bookings}
                        totalCents={totalCents}
                        isFinal={Boolean(confirmed)}
                    />
                </div>
            </div>
        </div>
    );
}

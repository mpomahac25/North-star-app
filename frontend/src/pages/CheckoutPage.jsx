import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
    ArrowLeft,
    CreditCard,
    ExternalLink,
    Film,
    Lock,
    ShieldCheck,
    Ticket,
} from "lucide-react";

import {
    createBookingBatch,
    cancelBooking,
} from "../api";

import {
    loadCartItems,
} from "../utils/cartStorage";

import {
    buildBookingItems,
    getCartSelectionKey,
    loadPreparedCart,
    savePreparedCart,
    removeBookedCartItems,
} from "../utils/cartBookingStorage";

import {
    formatSeatLabel,
    formatSeatSummary,
} from "../utils/seatMapLayout";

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
        <div
            className="summary-item-poster-fallback"
            aria-hidden="true"
        >
            <Film size={20} />
        </div>
    );
}

function validateBookingResponse(
    result,
    items,
    mode,
    isGuest,
) {
    const expectedStatus =
        mode === "checkout" ? "held" : "reserved";

    if (
        result?.mode !== mode ||
        result.currency !== "eur" ||
        !Number.isSafeInteger(result.amountCents) ||
        result.amountCents <= 0 ||
        !Array.isArray(result.bookings) ||
        result.bookings.length !== items.length
    ) {
        throw new Error(
            "The booking service returned an invalid response.",
        );
    }

    const bookingIds = new Set();
    let total = 0;

    for (const booking of result.bookings) {
        if (
            !Number.isSafeInteger(booking?.bookingId) ||
            booking.bookingId < 1 ||
            bookingIds.has(booking.bookingId) ||
            booking.status !== expectedStatus ||
            booking.currency !== "eur" ||
            !Number.isSafeInteger(booking.amountCents) ||
            booking.amountCents <= 0 ||
            !Array.isArray(booking.tickets) ||
            booking.tickets.length === 0 ||
            (isGuest &&
                !/^[A-Za-z0-9_-]{43}$/.test(
                    booking.bookingAccessToken ?? "",
                ))
        ) {
            throw new Error(
                "The booking service returned invalid booking details.",
            );
        }

        bookingIds.add(booking.bookingId);

        let bookingTotal = 0;

        for (const ticket of booking.tickets) {
            if (
                !Number.isSafeInteger(ticket?.priceCents) ||
                ticket.priceCents <= 0 ||
                !["adult", "child"].includes(ticket.ticketType)
            ) {
                throw new Error(
                    "The booking service returned invalid ticket details.",
                );
            }

            bookingTotal += ticket.priceCents;
        }

        if (bookingTotal !== booking.amountCents) {
            throw new Error(
                "The returned ticket prices do not match the booking total.",
            );
        }

        if (
            mode === "checkout" &&
            (
                !Number.isFinite(Date.parse(result.holdExpiresAt)) ||
                Date.parse(result.holdExpiresAt) <= Date.now() ||
                booking.holdExpiresAt !== result.holdExpiresAt
            )
        ) {
            throw new Error(
                "The booking service returned an invalid seat hold.",
            );
        }

        if (
            mode === "pay_later" &&
            (
                !Number.isFinite(
                    Date.parse(booking.reservationExpiresAt),
                ) ||
                Date.parse(booking.reservationExpiresAt) <= Date.now()
            )
        ) {
            throw new Error(
                "The booking service returned an invalid reservation deadline.",
            );
        }

        total += booking.amountCents;
    }

    const returnedItems = result.bookings.map((booking) => ({
        screeningId: booking.screeningId,
        seats: booking.tickets,
    }));

    if (
        total !== result.amountCents ||
        getCartSelectionKey(returnedItems) !==
        getCartSelectionKey(items)
    ) {
        throw new Error(
            "The returned bookings do not match your cart selection.",
        );
    }

    return result;
}

export default function CheckoutPage({
    user,
    authState,
}) {
    const [cart] = useState(loadCartItems);
    const items = cart.items;

    const [guestEmail, setGuestEmail] = useState("");
    const [prepared, setPrepared] = useState(loadPreparedCart);
    const [reservation, setReservation] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [errorMessage, setErrorMessage] = useState("");

    const busyRef = useRef(false);

    const authReady =
        authState === "signed-in" ||
        authState === "signed-out";

    const customerKey = user
        ? `user:${user.id ?? user.email}`
        : "guest";

    const selectionKey = getCartSelectionKey(items);

    const preparedForCustomer =
        authReady &&
        prepared?.customerKey === customerKey;

    const matchingPreparation =
        preparedForCustomer &&
        prepared.selectionKey === selectionKey;

    const completedReservation =
        authReady &&
            reservation?.customerKey === customerKey
            ? reservation
            : null;

    const confirmed = completedReservation ??
        (matchingPreparation ? prepared : null);

    const bookings = confirmed?.bookings ?? [];

    const bookingsByScreening = new Map(
        bookings.map((booking) => [
            String(booking.screeningId),
            booking,
        ]),
    );

    const ticketCount = items.reduce(
        (total, item) => total + item.seats.length,
        0,
    );

    const estimatedTotal = items.reduce(
        (total, item) => total + item.priceCents,
        0,
    );

    const totalCents =
        confirmed?.amountCents ?? estimatedTotal;

    const contactEmail =
        user?.email ??
        (preparedForCustomer ? prepared.email : guestEmail);

    const canPrepare =
        authReady &&
        !cart.storageUnavailable &&
        !isSubmitting &&
        !prepared &&
        !reservation &&
        items.length > 0;

    useEffect(() => {
        if (!prepared) return;

        const remaining =
            Date.parse(prepared.holdExpiresAt) - Date.now();

        const timer = window.setTimeout(() => {
            savePreparedCart(null);
            setPrepared(null);

            setErrorMessage(
                "Your seat hold has expired. Please reserve your seats again.",
            );
        }, Math.max(0, remaining));

        return () => window.clearTimeout(timer);
    }, [prepared]);

    async function prepareBookings(mode) {
        if (!canPrepare || busyRef.current) return;

        setErrorMessage("");

        if (
            typeof contactEmail !== "string" ||
            contactEmail.trim().length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
                contactEmail.trim(),
            )
        ) {
            setErrorMessage(
                "Please provide a valid email address.",
            );
            return;
        }

        if (
            mode === "pay_later" &&
            (!user || ticketCount > 6)
        ) {
            setErrorMessage(
                "Pay-later reservations require an account and no more than six tickets.",
            );
            return;
        }

        const existing = loadPreparedCart();

        if (existing) {
            setPrepared(existing);
            setErrorMessage(
                "An existing seat hold must be resolved first.",
            );
            return;
        }

        if (!savePreparedCart(null)) {
            setErrorMessage(
                "Browser session storage is required to safely prepare your booking.",
            );
            return;
        }

        busyRef.current = true;
        setIsSubmitting(true);

        try {
            const result = await createBookingBatch({
                email: contactEmail.trim(),
                mode,
                items: buildBookingItems(items),
            });

            validateBookingResponse(
                result,
                items,
                mode,
                !user,
            );

            const record = {
                ...result,
                selectionKey,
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
            setErrorMessage(
                error.message || "Could not reserve your seats.",
            );
        } finally {
            busyRef.current = false;
            setIsSubmitting(false);
        }
    }

    async function releaseSeats() {
        if (
            !preparedForCustomer ||
            isSubmitting ||
            busyRef.current
        ) {
            return;
        }

        busyRef.current = true;
        setIsSubmitting(true);
        setErrorMessage("");

        try {
            const results = await Promise.allSettled(
                prepared.bookings.map((booking) =>
                    cancelBooking(
                        booking.bookingId,
                        booking.bookingAccessToken,
                    ),
                ),
            );

            const remaining = prepared.bookings.filter(
                (_, index) =>
                    results[index].status === "rejected",
            );

            const holdStillActive =
                Date.parse(prepared.holdExpiresAt) > Date.now();

            const next = remaining.length && holdStillActive
                ? {
                    ...prepared,

                    // A partially released checkout cannot be paid.
                    selectionKey: null,

                    bookings: remaining,

                    amountCents: remaining.reduce(
                        (total, booking) =>
                            total + booking.amountCents,
                        0,
                    ),
                }
                : null;

            setPrepared(next);
            savePreparedCart(next);

            if (next) {
                setErrorMessage(
                    "Some seats could not be released. You may retry or allow the remaining hold to expire.",
                );
            }
        } finally {
            busyRef.current = false;
            setIsSubmitting(false);
        }
    }

    return (
        <div className="payment-page">
            <div className="payment-shell">
                <div className="payment-top-bar">
                    <Link
                        to="/cart"
                        className="payment-back-link"
                        onClick={(event) => {
                            if (busyRef.current) {
                                event.preventDefault();
                            }
                        }}
                    >
                        <ArrowLeft size={16} />
                        <span>Back to Cart</span>
                    </Link>

                    <ol
                        className="checkout-stepper"
                        aria-label="Checkout progress"
                    >
                        <li className="checkout-step completed">
                            <span className="checkout-step-num">01</span>
                            <span>Cart</span>
                        </li>

                        <li
                            className="checkout-step-divider"
                            aria-hidden="true"
                        >
                            /
                        </li>

                        <li
                            className={`checkout-step ${completedReservation
                                    ? "completed"
                                    : "active"
                                }`}
                        >
                            <span className="checkout-step-num">02</span>
                            <span>Payment</span>
                        </li>

                        <li
                            className="checkout-step-divider"
                            aria-hidden="true"
                        >
                            /
                        </li>

                        <li
                            className={`checkout-step ${completedReservation ? "active" : ""
                                }`}
                        >
                            <span className="checkout-step-num">03</span>
                            <span>Confirmation</span>
                        </li>
                    </ol>
                </div>

                <header className="payment-header">
                    <h1 className="payment-title">
                        {completedReservation
                            ? "Reservation confirmed"
                            : "Complete your payment"}
                    </h1>

                    <p className="payment-subtitle">
                        Reserve your seats and review the final ticket prices.
                    </p>
                </header>

                {errorMessage && (
                    <div
                        className="payment-alert payment-alert-error"
                        role="alert"
                    >
                        {errorMessage}
                    </div>
                )}

                {authState === "unavailable" && (
                    <div
                        className="payment-alert payment-alert-error"
                        role="alert"
                    >
                        Your sign-in status could not be verified.
                        Please reload the page.
                    </div>
                )}

                {cart.storageUnavailable && (
                    <div
                        className="payment-alert payment-alert-error"
                        role="alert"
                    >
                        Browser session storage is unavailable.
                        Checkout cannot safely continue.
                    </div>
                )}

                <div className="checkout-grid">
                    <section className="payment-card">
                        <div className="payment-card-header">
                            <div className="payment-card-icon">
                                <CreditCard size={20} />
                            </div>

                            <div>
                                <h2 className="payment-card-title">
                                    Booking details
                                </h2>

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
                                    <label
                                        className="payment-label"
                                        htmlFor="checkout-email"
                                    >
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
                                        disabled={
                                            !authReady || isSubmitting
                                        }
                                        onChange={(event) =>
                                            setGuestEmail(event.target.value)
                                        }
                                    />

                                    {!user && (
                                        <span className="payment-hint">
                                            You can purchase tickets without an account.
                                        </span>
                                    )}
                                </div>
                            )}

                            <div className="payment-field">
                                <span
                                    id="checkout-booking-id-label"
                                    className="payment-label"
                                >
                                    Booking ID
                                </span>

                                <div
                                    className="payment-readonly-value"
                                    aria-labelledby="checkout-booking-id-label"
                                >
                                    {bookings.length
                                        ? bookings.map(
                                            (booking) => `#${booking.bookingId}`,
                                        ).join(", ")
                                        : "No active booking"}
                                </div>
                            </div>

                            {!prepared && !reservation && (
                                <div
                                    className="payment-alert payment-alert-warning"
                                    role="status"
                                >
                                    {items.length > 0
                                        ? "Your seats have not been reserved yet."
                                        : "Your cart is empty."}
                                </div>
                            )}

                            {matchingPreparation && (
                                <div
                                    className="payment-alert payment-alert-success"
                                    role="status"
                                >
                                    Seats reserved until{" "}
                                    {new Date(
                                        prepared.holdExpiresAt,
                                    ).toLocaleTimeString("fi-FI")}.
                                    Review your final ticket prices.
                                </div>
                            )}

                            {prepared && authReady && !matchingPreparation && (
                                <div
                                    className="payment-alert payment-alert-warning"
                                    role="status"
                                >
                                    {preparedForCustomer
                                        ? "Your cart has changed since your seats were reserved. Release the existing seats before continuing."
                                        : "An existing seat hold belongs to another customer session. Return to that session or allow the hold to expire."}
                                </div>
                            )}

                            {completedReservation && (
                                <div
                                    className="payment-alert payment-alert-success"
                                    role="status"
                                >
                                    Your reservation was successful.
                                    Payment is required at least two hours
                                    before each screening.
                                </div>
                            )}

                            {!prepared && !reservation && (
                                <>
                                    <button
                                        className="payment-btn-primary"
                                        type="submit"
                                        disabled={!canPrepare}
                                    >
                                        {isSubmitting
                                            ? "Reserving seats..."
                                            : "Reserve seats"}
                                    </button>

                                    {user && (
                                        <button
                                            className="payment-btn-secondary"
                                            type="button"
                                            disabled={
                                                !canPrepare || ticketCount > 6
                                            }
                                            onClick={() =>
                                                prepareBookings("pay_later")
                                            }
                                        >
                                            Reserve now, pay later
                                        </button>
                                    )}

                                    {user && ticketCount > 6 && (
                                        <p className="payment-hint">
                                            Purchases exceeding six tickets
                                            require immediate payment.
                                        </p>
                                    )}
                                </>
                            )}

                            {preparedForCustomer && (
                                <button
                                    className="payment-btn-secondary"
                                    type="button"
                                    disabled={isSubmitting}
                                    onClick={releaseSeats}
                                >
                                    Release reserved seats
                                </button>
                            )}

                            {completedReservation ? (
                                <Link
                                    to="/profile"
                                    className="payment-btn-primary"
                                >
                                    View your reservations
                                </Link>
                            ) : (
                                <>
                                    <div className="stripe-security-box">
                                        <div className="stripe-security-row">
                                            <Lock
                                                size={16}
                                                className="stripe-security-icon"
                                            />

                                            <span>
                                                Card details are entered only on
                                                Stripe&apos;s secure checkout page.
                                            </span>
                                        </div>

                                        <div className="stripe-security-row">
                                            <ShieldCheck
                                                size={16}
                                                className="stripe-security-icon"
                                            />

                                            <span>
                                                The booking service verifies your seats
                                                and final ticket prices.
                                            </span>
                                        </div>
                                    </div>

                                    <button
                                        className="payment-btn-primary"
                                        type="button"
                                        disabled
                                    >
                                        <span>Proceed to Stripe Checkout</span>
                                        <ExternalLink size={16} />
                                    </button>

                                    <p className="stripe-powered-note">
                                        Payments powered by <strong>Stripe</strong>
                                        {" - "}Test sandbox mode
                                    </p>
                                </>
                            )}
                        </form>
                    </section>

                    <aside
                        className="payment-card checkout-summary-card"
                        aria-label="Order summary"
                    >
                        <div className="payment-card-header">
                            <div className="payment-card-icon gold">
                                <Ticket size={20} />
                            </div>

                            <div>
                                <h2 className="payment-card-title">
                                    Booking summary
                                </h2>

                                <p className="payment-card-caption">
                                    {ticketCount} tickets
                                </p>
                            </div>
                        </div>

                        {items.length > 0 ? (
                            <ul className="summary-item-list">
                                {items.map((item) => {
                                    const booking = bookingsByScreening.get(
                                        item.screeningId,
                                    );

                                    return (
                                        <li
                                            className="summary-item"
                                            key={item.id}
                                        >
                                            <div className="summary-item-main">
                                                <SummaryItemPoster
                                                    posterUrl={item.posterUrl}
                                                    title={item.movieTitle}
                                                />

                                                <div className="summary-item-info">
                                                    <p className="summary-item-title">
                                                        {item.movieTitle}
                                                    </p>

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
                                                            Seat {formatSeatLabel(ticket)}:
                                                            {" "}{ticket.ticketType}

                                                            {ticket.discountType
                                                                ? ` (${ticket.discountType} discount)`
                                                                : ""}

                                                            {" - "}
                                                            {formatCurrencyCents(
                                                                ticket.priceCents,
                                                            )}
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
                                                {formatCurrencyCents(
                                                    booking?.amountCents ??
                                                    item.priceCents,
                                                )}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : (
                            <div className="summary-placeholder-box">
                                <p className="summary-placeholder-title">
                                    No cart items
                                </p>

                                <Link to="/explore">
                                    Explore movies
                                </Link>
                            </div>
                        )}

                        <div className="summary-divider" />

                        <div className="summary-total-row">
                            <span className="summary-total-label">
                                {confirmed
                                    ? "Final total"
                                    : "Estimated total"}
                            </span>

                            <span className="summary-total-value">
                                {formatCurrencyCents(totalCents)}
                            </span>
                        </div>

                        <p className="summary-footnote">
                            {confirmed
                                ? "The booking service has calculated your final ticket prices."
                                : "Any applicable loyalty discounts will be included when your seats are reserved."}
                        </p>
                    </aside>
                </div>

                <footer className="payment-footer">
                    <span>Rio Cinema</span>
                    <span>Made for the big screen.</span>
                </footer>
            </div>
        </div>
    );
}
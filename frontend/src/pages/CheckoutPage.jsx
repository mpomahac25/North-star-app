import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft, CreditCard, ExternalLink, Film, Lock, ShieldCheck, Ticket } from "lucide-react";
import { createPaymentCheckoutSession } from "../api";
import "./CheckoutPage.css";

const ACTIVE_BOOKING_STORAGE_KEY = "rio_active_booking_id";
const ACTIVE_BOOKING_SUMMARY_KEY = "rio_active_booking_summary";
const MAX_BOOKING_ID = 2147483647;

function isValidBookingIdString(value) {
    if (typeof value !== "string") return false;
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return false;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= MAX_BOOKING_ID;
}

function resolveInitialBookingId(searchParams, locationState) {
    const queryId = searchParams.get("bookingId") || searchParams.get("booking_id");
    if (queryId && isValidBookingIdString(queryId)) {
        return queryId.trim();
    }

    const stateId = locationState?.bookingId;
    if (stateId !== undefined && stateId !== null && isValidBookingIdString(String(stateId))) {
        return String(stateId).trim();
    }

    try {
        const storedId = window.sessionStorage.getItem(ACTIVE_BOOKING_STORAGE_KEY);
        if (storedId && isValidBookingIdString(storedId)) {
            return storedId.trim();
        }
    } catch {
        // Ignore storage restrictions in private browsing modes
    }

    return "";
}

function resolveStoredSummary(bookingId) {
    if (!bookingId) return { items: [], totalFormatted: "" };

    try {
        const raw = window.sessionStorage.getItem(ACTIVE_BOOKING_SUMMARY_KEY);
        if (!raw) return { items: [], totalFormatted: "" };
        const parsed = JSON.parse(raw);
        if (String(parsed?.bookingId) !== bookingId) {
            return { items: [], totalFormatted: "" };
        }
        return {
            items: Array.isArray(parsed.items) ? parsed.items : [],
            totalFormatted: typeof parsed.totalFormatted === "string" ? parsed.totalFormatted : "",
        };
    } catch {
        return { items: [], totalFormatted: "" };
    }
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

export default function CheckoutPage({ onRedirect = (url) => window.location.assign(url) }) {
    const [searchParams] = useSearchParams();
    const location = useLocation();

    const bookingId = resolveInitialBookingId(searchParams, location.state);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [errorMessage, setErrorMessage] = useState("");
    const [fetchedMovieState, setFetchedMovieState] = useState({ movieId: "", item: null });

    const stateItems = useMemo(
        () => (Array.isArray(location.state?.items) ? location.state.items : []),
        [location.state],
    );
    const storedSummary = resolveStoredSummary(bookingId);

    const rawMovieId = searchParams.get("movieId") || location.state?.movieId || "";
    const movieId =
        typeof rawMovieId === "string" ? rawMovieId.trim() : String(rawMovieId || "").trim();

    useEffect(() => {
        if (!bookingId || stateItems.length === 0) return;

        try {
            window.sessionStorage.setItem(
                ACTIVE_BOOKING_SUMMARY_KEY,
                JSON.stringify({
                    bookingId,
                    items: stateItems,
                    totalFormatted:
                        typeof location.state?.totalFormatted === "string"
                            ? location.state.totalFormatted
                            : "",
                }),
            );
        } catch {
            // Ignore storage errors
        }
    }, [bookingId, location.state, stateItems]);

    useEffect(() => {
        if (stateItems.length > 0 || storedSummary.items.length > 0 || !movieId) return;
        let isCancelled = false;

        fetch(`/api/movies/${encodeURIComponent(movieId)}`, {
            credentials: "same-origin",
        })
            .then((response) => (response.ok ? response.json() : null))
            .then((movie) => {
                if (isCancelled || !movie) return;
                setFetchedMovieState({
                    movieId,
                    item: {
                        id: movie.id ?? movieId,
                        movieTitle: movie.title || "Cinema Ticket",
                        posterUrl: movie.posterUrl || null,
                        theatre: location.state?.theatre || searchParams.get("theatre") || "",
                        showtime: location.state?.showtime || searchParams.get("showtime") || "",
                        seats: location.state?.seats || searchParams.get("seats") || "",
                    },
                });
            })
            .catch(() => {
                // Ignore movie preview lookup errors on checkout
            });

        return () => {
            isCancelled = true;
        };
    }, [location.state, movieId, searchParams, stateItems.length, storedSummary.items.length]);

    const fetchedItems =
        fetchedMovieState.movieId === movieId && fetchedMovieState.item
            ? [fetchedMovieState.item]
            : [];

    const summaryItems =
        stateItems.length > 0
            ? stateItems
            : storedSummary.items.length > 0
              ? storedSummary.items
              : fetchedItems;

    const summaryTotal =
        typeof location.state?.totalFormatted === "string" && location.state.totalFormatted
            ? location.state.totalFormatted
            : storedSummary.totalFormatted;

    async function handleProceedToStripe(event) {
        event.preventDefault();
        if (isSubmitting) return;

        const cleanedId = bookingId.trim();
        if (!isValidBookingIdString(cleanedId)) {
            setErrorMessage(
                "No valid booking reference was found. Please return to your cart and select your seats again.",
            );
            return;
        }

        setIsSubmitting(true);
        setErrorMessage("");

        try {
            try {
                window.sessionStorage.setItem(ACTIVE_BOOKING_STORAGE_KEY, cleanedId);
            } catch {
                // Ignore storage errors
            }

            const sessionData = await createPaymentCheckoutSession(Number(cleanedId));

            if (!sessionData?.checkoutUrl) {
                throw new Error("Payment service did not return a Stripe checkout URL.");
            }

            onRedirect(sessionData.checkoutUrl);
        } catch (error) {
            setErrorMessage(
                error instanceof Error
                    ? error.message
                    : "Unable to start Stripe Checkout. Please try again.",
            );
        } finally {
            setIsSubmitting(false);
        }
    }

    return (
        <div className="payment-page">
            <div className="payment-shell">
                <div className="payment-top-bar">
                    <Link to="/cart" className="payment-back-link">
                        <ArrowLeft size={16} />
                        <span>Back to Cart</span>
                    </Link>

                    <ol className="checkout-stepper" aria-label="Checkout progress">
                        <li className="checkout-step completed">
                            <span className="checkout-step-num">01</span>
                            <span>Cart</span>
                        </li>
                        <li className="checkout-step-divider" aria-hidden="true">
                            /
                        </li>
                        <li className="checkout-step active" aria-current="step">
                            <span className="checkout-step-num">02</span>
                            <span>Payment</span>
                        </li>
                        <li className="checkout-step-divider" aria-hidden="true">
                            /
                        </li>
                        <li className="checkout-step">
                            <span className="checkout-step-num">03</span>
                            <span>Confirmation</span>
                        </li>
                    </ol>
                </div>

                <header className="payment-header">
                    <h1 className="payment-title">Complete your payment</h1>
                    <p className="payment-subtitle">
                        Review your booking reference and continue to Stripe&apos;s secure hosted
                        checkout.
                    </p>
                </header>

                {errorMessage && (
                    <div className="payment-alert payment-alert-error" role="alert">
                        <span>{errorMessage}</span>
                    </div>
                )}

                <div className="checkout-grid">
                    <section className="payment-card" aria-labelledby="stripe-payment-heading">
                        <div className="payment-card-header">
                            <div className="payment-card-icon">
                                <CreditCard size={20} />
                            </div>
                            <div>
                                <h2 id="stripe-payment-heading" className="payment-card-title">
                                    Stripe Hosted Checkout
                                </h2>
                                <p className="payment-card-caption">
                                    Card details are entered only on Stripe&apos;s encrypted page.
                                </p>
                            </div>
                        </div>

                        <form className="checkout-form" onSubmit={handleProceedToStripe} noValidate>
                            <div className="payment-field">
                                <span id="checkout-booking-id-label" className="payment-label">
                                    Booking ID
                                </span>
                                <div
                                    id="checkout-booking-id"
                                    className="payment-readonly-value"
                                    aria-labelledby="checkout-booking-id-label"
                                >
                                    {bookingId ? `#${bookingId}` : "No active booking"}
                                </div>
                                <span className="payment-hint">
                                    Locked automatically from your active cart reservation.
                                </span>
                            </div>

                            {!bookingId && (
                                <div className="payment-alert payment-alert-warning" role="status">
                                    <span>
                                        No active booking was detected. Return to{" "}
                                        <Link to="/cart" className="summary-edit-link">
                                            your cart
                                        </Link>{" "}
                                        or{" "}
                                        <Link to="/explore" className="summary-edit-link">
                                            browse movies
                                        </Link>{" "}
                                        to start a reservation.
                                    </span>
                                </div>
                            )}

                            <div className="stripe-security-box">
                                <div className="stripe-security-row">
                                    <Lock size={16} className="stripe-security-icon" />
                                    <span>
                                        You will be redirected to Stripe to complete your payment
                                        safely.
                                    </span>
                                </div>
                                <div className="stripe-security-row">
                                    <ShieldCheck size={16} className="stripe-security-icon" />
                                    <span>
                                        Final ticket prices and seat holds are verified on our
                                        server before payment.
                                    </span>
                                </div>
                            </div>

                            <button
                                type="submit"
                                className="payment-btn-primary"
                                disabled={isSubmitting || !bookingId}
                            >
                                <span>
                                    {isSubmitting
                                        ? "Redirecting to Stripe..."
                                        : "Proceed to Stripe Checkout"}
                                </span>
                                <ExternalLink size={16} />
                            </button>

                            <p className="stripe-powered-note">
                                Payments powered by <strong>Stripe</strong> · Test sandbox mode
                            </p>
                        </form>
                    </section>

                    <aside
                        className="payment-card checkout-summary-card"
                        aria-label="Order summary"
                    >
                        <div className="summary-header-row">
                            <div className="payment-card-header">
                                <div className="payment-card-icon gold">
                                    <Ticket size={20} />
                                </div>
                                <div>
                                    <h2 className="payment-card-title">Booking summary</h2>
                                    <p className="payment-card-caption">
                                        {bookingId
                                            ? `Reference #${bookingId}`
                                            : "Awaiting booking reference"}
                                    </p>
                                </div>
                            </div>
                            <Link to="/cart" className="summary-edit-link">
                                Edit in cart
                            </Link>
                        </div>

                        {summaryItems.length > 0 ? (
                            <ul className="summary-item-list">
                                {summaryItems.map((item, idx) => {
                                    const movieTitle =
                                        item.movieTitle || item.title || "Cinema Ticket";
                                    const posterUrl = item.posterUrl || item.poster || null;

                                    return (
                                        <li key={item.id ?? idx} className="summary-item">
                                            <div className="summary-item-main">
                                                <SummaryItemPoster
                                                    posterUrl={posterUrl}
                                                    title={movieTitle}
                                                />
                                                <div className="summary-item-info">
                                                    <p className="summary-item-title">
                                                        {movieTitle}
                                                    </p>
                                                    <p className="summary-item-meta">
                                                        {[item.theatre, item.showtime, item.seats]
                                                            .filter(Boolean)
                                                            .join(" · ")}
                                                    </p>
                                                </div>
                                            </div>
                                            {item.priceFormatted && (
                                                <span className="summary-item-price">
                                                    {item.priceFormatted}
                                                </span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : (
                            <div className="summary-placeholder-box">
                                <p className="summary-placeholder-title">
                                    Server-verified booking details
                                </p>
                                <p className="summary-placeholder-text">
                                    Your selected screening, seat numbers, and exact EUR total are
                                    locked to Booking{" "}
                                    <strong>{bookingId ? `#${bookingId}` : "ID"}</strong> and
                                    displayed on the Stripe payment screen.
                                </p>
                            </div>
                        )}

                        <div className="summary-divider" />

                        <div className="summary-total-row">
                            <span className="summary-total-label">Total</span>
                            <span className="summary-total-value">
                                {summaryTotal || "Calculated at Stripe"}
                            </span>
                        </div>

                        <p className="summary-footnote">
                            Your seats remain reserved while you complete checkout. Once Stripe
                            confirms payment, your booking status updates automatically.
                        </p>
                    </aside>

                    <p className="summary-advisory-note">
                        <Ticket size={15} className="summary-advisory-icon" />
                        <span>
                            Review your dates and seats before completing payment. To make changes,
                            return to your cart.
                        </span>
                    </p>
                </div>
                <footer className="payment-footer">
                    <span>Rio Cinema</span>
                    <span>Made for the big screen.</span>
                </footer>
            </div>
        </div>
    );
}

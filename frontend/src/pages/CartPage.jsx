import { useEffect, useRef, useState } from "react";
import {
    ArrowRight,
    ArrowUpRight,
    CalendarDays,
    MapPin,
    Pencil,
    Ticket,
    Trash2,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { fetchMovieScreenings } from "../api";
import { loadCartItems, normalizeCartItems, saveCartItems } from "../utils/cartStorage";
import { formatSeatSummary } from "../utils/seatMapLayout";
import { estimateCartPrice, isValidTicketPrice } from "../utils/cartPricing";
import "./CartPage.css";

const euro = new Intl.NumberFormat("fi-FI", {
    style: "currency",
    currency: "EUR",
});

function formatCurrency(cents) {
    return euro.format(cents / 100);
}

function CartItem({ item, onRemove, onTicketTypeChange }) {
    return (
        <article className="cart-item">
            {item.posterUrl ? (
                <img
                    className="cart-item-poster"
                    src={item.posterUrl}
                    alt={`${item.movieTitle} poster`}
                />
            ) : (
                <div className="cart-item-poster cart-item-poster-placeholder" aria-hidden="true" />
            )}
            <div className="cart-item-details">
                <div className="cart-item-heading">
                    <h2>{item.movieTitle}</h2>
                    <span className="cart-item-price">{formatCurrency(item.priceCents)}</span>
                </div>
                <p className="cart-item-meta">
                    <MapPin aria-hidden="true" size={13} />
                    {item.theatre}
                    {item.showtime && (
                        <>
                            <span aria-hidden="true">·</span>
                            {item.showtime}
                        </>
                    )}
                </p>
                <p className="cart-item-seats">
                    {formatSeatSummary(item.seats)} · {item.seats.length} tickets
                </p>
                <div className="cart-ticket-types">
                    {item.seats.map((seat) => {
                        const seatLabel =
                            seat.row === 0
                                ? `Wheelchair W${seat.number}`
                                : `Row ${seat.row}, seat ${seat.number}`;

                        return (
                            <label className="cart-ticket-type" key={`${seat.row}:${seat.number}`}>
                                <span>{seatLabel}</span>

                                <select
                                    aria-label={`Ticket type for ${seatLabel} in ${item.movieTitle}`}
                                    value={seat.ticketType}
                                    disabled={!isValidTicketPrice(item.unitPriceCents)}
                                    onChange={(event) =>
                                        onTicketTypeChange(item.id, seat, event.target.value)
                                    }
                                >
                                    <option value="adult">Adult</option>
                                    <option value="child">Child (12 or under)</option>
                                </select>
                            </label>
                        );
                    })}
                </div>
                <div className="cart-item-actions">
                    <Link
                        className="cart-text-link"
                        to={`/seats/${encodeURIComponent(item.movieId)}?screeningId=${encodeURIComponent(item.screeningId)}`}
                        state={{
                            selectedScreeningId: item.screeningId,
                            selectedSeats: item.seats,
                        }}
                    >
                        <Pencil aria-hidden="true" size={13} />
                        Edit seats
                    </Link>
                    <button
                        className="cart-remove-button"
                        onClick={() => onRemove(item.id)}
                        type="button"
                    >
                        <Trash2 aria-hidden="true" size={13} />
                        Remove
                    </button>
                </div>
            </div>
        </article>
    );
}

function CheckoutPanel({ items, totalCents }) {
    return (
        <section className="cart-panel checkout-panel" aria-labelledby="checkout-title">
            <h2 id="checkout-title">Ready for the big screen?</h2>
            <p className="checkout-description">Review your bookings and continue to checkout.</p>
            <div className="checkout-total">
                <span>Estimated total</span>
                <strong>{formatCurrency(totalCents)}</strong>
            </div>
            <Link className="checkout-button" to="/checkout" state={{ cartItems: items }}>
                Proceed to checkout
                <ArrowRight aria-hidden="true" size={16} />
            </Link>
        </section>
    );
}

export default function CartPage() {
    const location = useLocation();
    const [storedCart] = useState(loadCartItems);
    const routeCart = Array.isArray(location.state?.cartItems)
        ? normalizeCartItems(location.state.cartItems)
        : null;
    const initialInvalidItemsCount =
        (routeCart?.invalidItemsCount ?? storedCart.invalidItemsCount) +
        (Number.isSafeInteger(location.state?.cartInvalidItemsCount)
            ? location.state.cartInvalidItemsCount
            : 0);
    const [items, setItems] = useState(() => {
        return routeCart?.items ?? storedCart.items;
    });
    const itemsRef = useRef(items);
    const [cartNotice, setCartNotice] = useState(() =>
        initialInvalidItemsCount > 0
            ? "A cart item with invalid or duplicate seat data was removed. Please review your cart."
            : "",
    );
    const [storageWarning, setStorageWarning] = useState(
        Boolean(location.state?.cartStorageUnavailable || storedCart.storageUnavailable),
    );

    useEffect(() => {
        let cancelled = false;

        async function validateScreenings() {
            const notices = [];
            if (initialInvalidItemsCount > 0) {
                notices.push(
                    "A cart item with invalid or duplicate seat data was removed. Please review your cart.",
                );
                if (!saveCartItems(itemsRef.current)) {
                    setStorageWarning(true);
                }
            }

            const movieIds = [...new Set(itemsRef.current.map((item) => item.movieId))];
            const results = await Promise.all(
                movieIds.map(async (movieId) => {
                    try {
                        const screenings = await fetchMovieScreenings(movieId);
                        if (!Array.isArray(screenings)) {
                            throw new Error("Screening list response was invalid.");
                        }
                        return {
                            movieId,
                            screeningIds: new Map(
                                screenings
                                    .filter((screening) => screening?.id != null)
                                    .map((screening) => [String(screening.id), screening]),
                            ),
                        };
                    } catch {
                        return { movieId, screeningIds: null };
                    }
                }),
            );

            if (cancelled) return;

            const verifiedScreenings = new Map(
                results.map((result) => [result.movieId, result.screeningIds]),
            );
            const unavailableItems = itemsRef.current.filter((item) => {
                const screeningIds = verifiedScreenings.get(item.movieId);
                return screeningIds && !screeningIds.has(item.screeningId);
            });

            if (unavailableItems.length > 0) {
                const unavailableKeys = new Set(
                    unavailableItems.map((item) => `${item.movieId}:${item.screeningId}`),
                );
                const nextItems = itemsRef.current.filter(
                    (item) => !unavailableKeys.has(`${item.movieId}:${item.screeningId}`),
                );
                itemsRef.current = nextItems;
                setItems(nextItems);
                if (!saveCartItems(nextItems)) {
                    setStorageWarning(true);
                }
                notices.push(
                    `${unavailableItems.length} screening${unavailableItems.length === 1 ? "" : "s"} no longer available and removed from your cart.`,
                );
            }

            const repricedItems = itemsRef.current.map((item) => {
                const screening = verifiedScreenings.get(item.movieId)?.get(item.screeningId);

                const unitPriceCents = screening?.priceCents;

                if (!isValidTicketPrice(unitPriceCents)) {
                    return item;
                }

                const priceCents = estimateCartPrice(item.seats, unitPriceCents);

                if (unitPriceCents === item.unitPriceCents && priceCents === item.priceCents) {
                    return item;
                }

                return {
                    ...item,
                    unitPriceCents,
                    priceCents,
                };
            });

            if (repricedItems.some((item, index) => item !== itemsRef.current[index])) {
                itemsRef.current = repricedItems;
                setItems(repricedItems);

                if (!saveCartItems(repricedItems)) {
                    setStorageWarning(true);
                }
            }

            const unverifiedCount = results.filter((result) => result.screeningIds === null).length;
            if (unverifiedCount > 0) {
                notices.push(
                    `Could not verify availability for ${unverifiedCount} screening list${unverifiedCount === 1 ? "" : "s"}. Your cart items were kept; please review them before checkout.`,
                );
            }

            setCartNotice(notices.join(" "));
        }

        validateScreenings();
        return () => {
            cancelled = true;
        };
    }, [initialInvalidItemsCount]);

    const ticketCount = items.reduce((count, item) => count + item.seats.length, 0);
    const totalCents = items.reduce((total, item) => total + item.priceCents, 0);

    function updateTicketType(itemId, selectedSeat, ticketType) {
        if (!["adult", "child"].includes(ticketType)) return;

        const nextItems = itemsRef.current.map((item) => {
            if (item.id !== itemId || !isValidTicketPrice(item.unitPriceCents)) {
                return item;
            }

            const seats = item.seats.map((seat) =>
                seat.row === selectedSeat.row && seat.number === selectedSeat.number
                    ? { ...seat, ticketType }
                    : seat,
            );

            return {
                ...item,
                seats,
                priceCents: estimateCartPrice(seats, item.unitPriceCents),
            };
        });

        itemsRef.current = nextItems;
        setItems(nextItems);

        if (!saveCartItems(nextItems)) {
            setStorageWarning(true);
        }
    }

    function removeItem(itemId) {
        const nextItems = items.filter((item) => item.id !== itemId);
        itemsRef.current = nextItems;
        setItems(nextItems);
        if (!saveCartItems(nextItems)) {
            setStorageWarning(true);
        }
    }

    return (
        <div className="cart-page">
            <header className="cart-page-header">
                <div>
                    <h1>Shopping cart</h1>
                    <p>
                        {items.length} {items.length === 1 ? "booking" : "bookings"} · {ticketCount}{" "}
                        {ticketCount === 1 ? "ticket" : "tickets"}
                    </p>
                </div>
                <Link className="cart-explore-link" to="/explore">
                    Continue exploring
                    <ArrowUpRight aria-hidden="true" size={16} />
                </Link>
            </header>

            {storageWarning && (
                <p className="cart-storage-warning" role="status">
                    This cart is available only until you leave this page because browser storage is
                    unavailable.
                </p>
            )}

            {cartNotice && (
                <p className="cart-storage-warning" role="status">
                    {cartNotice}
                </p>
            )}

            {items.length ? (
                <div className="cart-layout">
                    <div className="cart-bookings-column">
                        <section className="cart-items" aria-label="Your bookings">
                            {items.map((item) => (
                                <CartItem
                                    item={item}
                                    key={item.id}
                                    onRemove={removeItem}
                                    onTicketTypeChange={updateTicketType}
                                />
                            ))}
                        </section>

                        <section
                            className="cart-panel order-summary"
                            aria-labelledby="order-summary-title"
                        >
                            <h2 id="order-summary-title">Order summary</h2>
                            <dl className="order-summary-lines">
                                <div className="order-total">
                                    <dt>Estimated total</dt>
                                    <dd>{formatCurrency(totalCents)}</dd>
                                </div>
                            </dl>

                            <p className="cart-reminder">
                                Final prices, including any loyalty discounts, are calculated when
                                your seats are reserved.
                            </p>
                        </section>

                        <p className="cart-reminder">
                            <Ticket aria-hidden="true" size={14} />
                            Review your dates and seats before completing payment.
                        </p>
                    </div>

                    <CheckoutPanel items={items} totalCents={totalCents} />
                </div>
            ) : (
                <section className="cart-empty cart-panel" aria-live="polite">
                    <CalendarDays aria-hidden="true" size={32} />
                    <h2>Your cart is empty</h2>
                    <p>Explore movies and choose a screening to book your seats.</p>
                    <Link className="cart-empty-button" to="/explore">
                        Explore movies
                    </Link>
                </section>
            )}
        </div>
    );
}
